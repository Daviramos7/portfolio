// M31 / M31b: tela de entrada como semáforo de largada + transição cinematográfica.
// Garante: 1ª visita apenas, 5 luzes vermelhas acendendo + fundo vermelho progressivo, clique (inclusive durante as
// vermelhas) -> verde + fundo verde + zoom -> destino correto, reduced motion só com cor/opacidade (sem transform/scale),
// WCAG 2.3.1 (nenhuma animação com período < 333 ms alternando cor), dica Esc oculta em <= 760px / pointer: coarse,
// foco/teclado/Esc, URL skip, storage bloqueado, áudio OFF, PT/EN e sem overflow em 1440/390/320.
// Defina DRF_M31_CAPTURE_DIR ou --capture-dir=<pasta> para salvar os prints da M31b.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { portfolioContent } from '../src/content/portfolio.ts'
import {
  ENTRY_LAUNCH_DURATION_MS,
  ENTRY_LIGHT_COUNT,
  ENTRY_LIGHT_FADE_MS,
  ENTRY_RED_INITIAL_DELAY_MS,
  ENTRY_RED_STEP_MS,
  ENTRY_REDUCED_LAUNCH_DURATION_MS,
  entryLabels,
  entryStorageKey,
  hasEntryChoice,
  readEntryChoice,
  recordEntryChoice,
  resetEntryMemoryForTest,
  shouldShowEntryScreen,
  urlSkipsEntryScreen,
} from '../src/features/entryScreen.ts'
import { openBrowser } from './cdpBrowser.mjs'

const base = process.env.DRF_M31_URL ?? 'http://127.0.0.1:5175/'

test('entry screen logic: first visit, persistence, URL skip rules, blocked storage, safe timings and PT/EN labels', () => {
  resetEntryMemoryForTest()
  const map = new Map()
  const store = {
    getItem: key => map.get(key) ?? null,
    setItem: (key, value) => { map.set(key, String(value)) },
  }

  assert.equal(shouldShowEntryScreen(new URL('https://drf.example/'), portfolioContent, () => store), true)
  assert.equal(shouldShowEntryScreen(new URL('https://drf.example/?lang=en'), portfolioContent, () => store), true)
  assert.equal(urlSkipsEntryScreen(new URL('https://drf.example/?mode=recruiter'), portfolioContent), true)
  assert.equal(urlSkipsEntryScreen(new URL('https://drf.example/?mode=immersive'), portfolioContent), true)
  assert.equal(urlSkipsEntryScreen(new URL('https://drf.example/#garage/atleta-hibrido'), portfolioContent), true)
  assert.equal(urlSkipsEntryScreen(new URL('https://drf.example/#driver-profile/atleta-hibrido'), portfolioContent), true)
  assert.equal(shouldShowEntryScreen(new URL('https://drf.example/?mode=recruiter'), portfolioContent, () => store), false)
  assert.equal(shouldShowEntryScreen(new URL('https://drf.example/?mode=immersive'), portfolioContent, () => store), false)
  assert.equal(shouldShowEntryScreen(new URL('https://drf.example/#garage/stock-data-pipeline'), portfolioContent, () => store), false)

  recordEntryChoice('recruiter', () => store)
  assert.equal(map.get(entryStorageKey), 'recruiter')
  assert.equal(readEntryChoice(() => store), 'recruiter')
  assert.equal(hasEntryChoice(() => store), true)
  assert.equal(shouldShowEntryScreen(new URL('https://drf.example/'), portfolioContent, () => store), false)

  // Storage bloqueado: mostra uma vez por página, nunca lança exceção.
  resetEntryMemoryForTest()
  const blocked = () => { throw new Error('SecurityError') }
  const throwingStore = {
    getItem: () => { throw new Error('denied') },
    setItem: () => { throw new Error('denied') },
  }
  assert.equal(shouldShowEntryScreen(new URL('https://drf.example/'), portfolioContent, blocked), true)
  assert.equal(shouldShowEntryScreen(new URL('https://drf.example/'), portfolioContent, () => throwingStore), true)
  assert.doesNotThrow(() => recordEntryChoice('immersive', blocked))
  assert.doesNotThrow(() => recordEntryChoice('immersive', () => throwingStore))
  assert.equal(hasEntryChoice(blocked), true)
  assert.equal(shouldShowEntryScreen(new URL('https://drf.example/'), portfolioContent, blocked), false)

  // Constantes de tempo: 5 luzes (~2s), transição pós-clique (~0,8-1,2s), WCAG 2.3.1 (>= 333ms).
  assert.equal(ENTRY_LIGHT_COUNT, 5)
  assert.ok(ENTRY_RED_STEP_MS >= 333, `red light step (${ENTRY_RED_STEP_MS}ms) must be >= 333ms (WCAG 2.3.1)`)
  assert.ok(ENTRY_LIGHT_FADE_MS >= 333, `light fade (${ENTRY_LIGHT_FADE_MS}ms) must be >= 333ms`)
  const totalRedMs = ENTRY_RED_INITIAL_DELAY_MS + (ENTRY_LIGHT_COUNT - 1) * ENTRY_RED_STEP_MS + ENTRY_LIGHT_FADE_MS
  assert.ok(totalRedMs >= 1600 && totalRedMs <= 2400, `red sequence takes ~2s (${totalRedMs}ms)`)
  assert.ok(ENTRY_LAUNCH_DURATION_MS >= 800 && ENTRY_LAUNCH_DURATION_MS <= 1200, `launch transition takes 0.8-1.2s (${ENTRY_LAUNCH_DURATION_MS}ms)`)
  assert.ok(ENTRY_REDUCED_LAUNCH_DURATION_MS >= 800 && ENTRY_REDUCED_LAUNCH_DURATION_MS <= 1200, `reduced launch takes 0.8-1.2s (${ENTRY_REDUCED_LAUNCH_DURATION_MS}ms)`)

  // Textos PT/EN obrigatórios e sem marcas reais.
  assert.equal(entryLabels.pt.summaryTitle, 'Ver resumo')
  assert.equal(entryLabels.en.summaryTitle, 'View summary')
  assert.equal(entryLabels.pt.garageTitle, 'Explorar a garagem')
  assert.equal(entryLabels.en.garageTitle, 'Explore the garage')
  assert.ok(entryLabels.pt.escHint.includes('Esc'))
  assert.ok(entryLabels.en.escHint.includes('Esc'))
  const combined = [...Object.values(entryLabels.pt), ...Object.values(entryLabels.en)].join(' ')
  assert.doesNotMatch(combined, /\b(F1|FIA|Formula 1|Ferrari|McLaren|Mercedes|Red Bull)\b/i)
})

test('entry screen in browser: start lights, green launch zoom, safe timings, reduced motion, Esc hint, URL skip, blocked storage, PT/EN, 1440/390/320', { timeout: 240000 }, async () => {
  const captureDir = process.env.DRF_M31_CAPTURE_DIR
    ?? process.argv.find(arg => arg.startsWith('--capture-dir='))?.slice('--capture-dir='.length)
  if (captureDir) await mkdir(captureDir, { recursive: true })

  const browser = await openBrowser(base)
  const entryDialog = `document.querySelector('.drf-entry-stage[role="dialog"][aria-modal="true"]')`
  const clearVisit = () => browser.evaluate(`(() => {
    localStorage.removeItem('drf-engineering.entry.v1')
    localStorage.removeItem('drf-engineering.preferences.v1')
    return true
  })()`)
  const hasEntry = () => browser.evaluate(`!!${entryDialog}`)
  const sleep = ms => new Promise(done => setTimeout(done, ms))

  const waitRedReady = async () => {
    await browser.waitFor(`document.querySelector('.drf-entry')?.dataset.phase === 'ready'`, 60)
    await sleep(420)
    await browser.frames()
  }

  const saveShot = async (name, waitForReady = true) => {
    if (!captureDir) return
    if (waitForReady) await waitRedReady()
    await browser.frames()
    await writeFile(`${captureDir}/${name}.png`, Buffer.from(await browser.screenshot(), 'base64'))
  }

  const checkLayout = () => browser.evaluate(`(() => {
    const stage = ${entryDialog}
    const buttons = [...stage.querySelectorAll('button.drf-entry-choice')]
    const inside = el => {
      const r = el.getBoundingClientRect()
      return r.left >= -0.5 && r.top >= -0.5 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5
    }
    const targetsOk = buttons.length === 2 && buttons.every(b => {
      const r = b.getBoundingClientRect()
      return r.width >= 44 && r.height >= 44 && inside(b)
    })
    const textFits = [...stage.querySelectorAll('h1, p, button, span')].every(el => {
      if (getComputedStyle(el).display === 'none') return true
      return el.scrollWidth <= el.clientWidth + 1
    })
    return {
      overflow: document.documentElement.scrollWidth > innerWidth,
      stageInside: inside(stage),
      targetsOk,
      textFits,
      buttonCount: buttons.length,
    }
  })()`)

  const checkNoFastColorFlicker = () => browser.evaluate(`(() => {
    const violations = []
    // 1. Checa animações ativas dentro de .drf-entry (WCAG 2.3.1: nenhum período < 333ms alternando cor/luz).
    for (const anim of document.getAnimations()) {
      const target = anim.effect?.target
      if (!target?.closest?.('.drf-entry')) continue
      const timing = anim.effect.getTiming()
      const duration = Number(timing.duration) || 0
      const iterations = Number(timing.iterations) || 1
      const frames = anim.effect.getKeyframes()
      const touchesColorOrLight = frames.some(f =>
        'backgroundColor' in f || 'background' in f || 'color' in f || 'opacity' in f || 'boxShadow' in f || 'filter' in f,
      )
      const isCssAnim = typeof CSSAnimation !== 'undefined' && anim instanceof CSSAnimation
      if (isCssAnim && touchesColorOrLight && (duration < 333 || iterations === Infinity)) {
        violations.push({ kind: 'animation', name: anim.animationName, duration, iterations })
      }
    }
    // 2. Checa duração de transição das luzes e camadas de fundo (sem piscar < 333ms).
    for (const el of document.querySelectorAll('.drf-entry-wash, .drf-lamp')) {
      const durations = getComputedStyle(el).transitionDuration
        .split(',')
        .map(raw => raw.trim().endsWith('ms') ? parseFloat(raw) : parseFloat(raw) * 1000)
        .filter(n => !Number.isNaN(n) && n > 0)
      for (const d of durations) {
        if (d < 333) violations.push({ kind: 'transition', className: el.className, duration: d })
      }
    }
    // 3. Checa regras @keyframes drf-entry-* nas stylesheets carregadas.
    for (const sheet of document.styleSheets) {
      let rules
      try { rules = sheet.cssRules } catch { continue }
      for (const rule of rules) {
        if (rule.type === CSSRule.KEYFRAMES_RULE && rule.name.startsWith('drf-entry-')) {
          const steps = [...rule.cssRules].map(r => r.keyText)
          const hasAlternatingColors = [...rule.cssRules].filter(r =>
            r.style.backgroundColor || r.style.background || r.style.color,
          ).length >= 3
          if (hasAlternatingColors) {
            violations.push({ kind: 'keyframe-color-cycle', name: rule.name, steps })
          }
        }
      }
    }
    return violations
  })()`)

  const checkReducedTransforms = () => browser.evaluate(`(() => {
    const anims = document.getAnimations().filter(a => a.effect?.target?.closest?.('.drf-entry'))
    const badAnims = []
    for (const a of anims) {
      const frames = a.effect.getKeyframes()
      const hasTransform = frames.some(f =>
        ('transform' in f && f.transform && f.transform !== 'none')
        || ('translate' in f && f.translate && f.translate !== 'none')
        || ('scale' in f && f.scale && f.scale !== 'none')
        || ('rotate' in f && f.rotate && f.rotate !== 'none'),
      )
      if (hasTransform) {
        badAnims.push({ name: a.animationName ?? a.transitionProperty ?? 'unknown', frames })
      }
    }
    const transformedEls = [...document.querySelectorAll('.drf-entry, .drf-entry *')]
      .filter(el => {
        const t = getComputedStyle(el).transform
        return t && t !== 'none'
      })
      .map(el => el.className)
    return { badAnims, transformedEls }
  })()`)

  const sendTab = async (shift = false) => {
    await browser.command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, ...(shift ? { modifiers: 8 } : {}) })
    await browser.command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, ...(shift ? { modifiers: 8 } : {}) })
  }

  const sendEnter = async () => {
    await browser.command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r', unmodifiedText: '\r' })
    await browser.command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
  }

  try {
    // 1. 1440×900 PT — sequência das 5 luzes vermelhas + fundo ficando mais vermelho + clique -> verde -> zoom -> garagem.
    await browser.viewport(1440, 900, false)
    await browser.load('/?lang=pt')
    assert.equal(await hasEntry(), true, 'entry screen appears on first visit to /')

    const initial = await browser.evaluate(`(() => {
      const first = document.querySelector('[data-entry-action="recruiter"]')
      const second = document.querySelector('[data-entry-action="immersive"]')
      const redLamps = [...document.querySelectorAll('.drf-lamp-red')]
      const greenLamps = [...document.querySelectorAll('.drf-lamp-green')]
      const escHint = document.querySelector('.drf-entry-esc-hint')
      return {
        focusedAction: document.activeElement?.getAttribute('data-entry-action'),
        firstLabel: first?.querySelector('.drf-entry-choice-label')?.textContent?.trim(),
        secondLabel: second?.querySelector('.drf-entry-choice-label')?.textContent?.trim(),
        firstPointer: getComputedStyle(first).pointerEvents,
        secondPointer: getComputedStyle(second).pointerEvents,
        firstDisabled: first.disabled,
        secondDisabled: second.disabled,
        podCount: document.querySelectorAll('.drf-gantry-pod').length,
        redCount: redLamps.length,
        greenCount: greenLamps.length,
        allRound: [...redLamps, ...greenLamps].every(el => getComputedStyle(el).borderRadius === '50%'),
        escHintVisible: escHint ? getComputedStyle(escHint).display !== 'none' : false,
      }
    })()`)

    assert.equal(initial.focusedAction, 'recruiter', 'initial focus is on the first button')
    assert.equal(initial.firstLabel, 'Ver resumo')
    assert.equal(initial.secondLabel, 'Explorar a garagem')
    assert.equal(initial.firstPointer, 'auto')
    assert.equal(initial.secondPointer, 'auto')
    assert.equal(initial.firstDisabled, false)
    assert.equal(initial.secondDisabled, false)
    assert.equal(initial.podCount, 5, 'five start light pods rendered')
    assert.equal(initial.redCount, 5, 'five round red lamps rendered')
    assert.equal(initial.greenCount, 5, 'five round green lamps rendered')
    assert.equal(initial.allRound, true, 'all lamps are circular')
    assert.equal(initial.escHintVisible, true, 'Esc hint is visible on desktop 1440px')
    assert.deepEqual(await checkNoFastColorFlicker(), [], 'no <333ms color-flicker animations during arming')

    // Sequência vermelha progressiva 1 -> 5 (frames 1, 2 e 3 quando captureDir está ativo).
    await browser.waitFor(`Number(document.querySelector('.drf-entry')?.dataset.redLights ?? 0) >= 1`, 60)
    await sleep(220)
    const earlyState = await browser.evaluate(`({
      redLights: Number(document.querySelector('.drf-entry')?.dataset.redLights ?? 0),
      redOpacity: parseFloat(getComputedStyle(document.querySelector('.drf-entry-wash-red')).opacity),
    })`)
    assert.ok(earlyState.redLights >= 1 && earlyState.redLights <= 3, `red lights start progressively (got ${earlyState.redLights})`)
    if (captureDir) await saveShot('seq-1440-pt-01-red-start', false)

    await browser.waitFor(`Number(document.querySelector('.drf-entry')?.dataset.redLights ?? 0) >= 3`, 60)
    await sleep(180)
    if (captureDir) await saveShot('seq-1440-pt-02-red-mid', false)

    await waitRedReady()
    const fullRedState = await browser.evaluate(`({
      phase: document.querySelector('.drf-entry')?.dataset.phase,
      redLights: Number(document.querySelector('.drf-entry')?.dataset.redLights),
      litRedCount: document.querySelectorAll('.drf-lamp-red[data-lit="true"]').length,
      litGreenCount: document.querySelectorAll('.drf-lamp-green[data-lit="true"]').length,
      redOpacity: parseFloat(getComputedStyle(document.querySelector('.drf-entry-wash-red')).opacity),
    })`)
    assert.equal(fullRedState.phase, 'ready')
    assert.equal(fullRedState.redLights, 5)
    assert.equal(fullRedState.litRedCount, 5, 'all 5 red lights lit at end of arming')
    assert.equal(fullRedState.litGreenCount, 0, 'green lights remain off before click')
    assert.ok(fullRedState.redOpacity > earlyState.redOpacity && fullRedState.redOpacity >= 0.9, `red backdrop intensified (${earlyState.redOpacity} -> ${fullRedState.redOpacity})`)
    assert.deepEqual(await checkLayout(), { overflow: false, stageInside: true, targetsOk: true, textFits: true, buttonCount: 2 })

    await saveShot('seq-1440-pt-03-red-all', false)
    await saveShot('entry-1440-pt', false)

    // Clique em "Explorar a garagem" -> verificação em tempo real (sem screenshot bloqueando o timer de 980ms).
    await browser.click('[data-entry-action="immersive"]')
    await browser.waitFor(`(() => {
      const wash = document.querySelector('.drf-entry-wash-green')
      return !!wash && parseFloat(getComputedStyle(wash).opacity) > 0.35
    })()`, 30)
    const greenState = await browser.evaluate(`({
      exists: !!document.querySelector('.drf-entry'),
      phase: document.querySelector('.drf-entry')?.dataset.phase,
      signal: document.querySelector('.drf-entry')?.dataset.signal,
      litRedCount: document.querySelectorAll('.drf-lamp-red[data-lit="true"]').length,
      litGreenCount: document.querySelectorAll('.drf-lamp-green[data-lit="true"]').length,
      greenWashOpacity: parseFloat(getComputedStyle(document.querySelector('.drf-entry-wash-green')).opacity),
    })`)
    assert.equal(greenState.exists, true, 'entry screen holds transition during launch')
    assert.equal(greenState.phase, 'launching')
    assert.equal(greenState.signal, 'green')
    assert.equal(greenState.litRedCount, 0, 'red lights turn off when green lights turn on')
    assert.equal(greenState.litGreenCount, 5, 'all 5 green lights turn on after click')
    assert.ok(greenState.greenWashOpacity > 0.35, `green backdrop rises after click (${greenState.greenWashOpacity})`)
    assert.deepEqual(await checkNoFastColorFlicker(), [], 'no <333ms color-flicker animations during launch')

    await browser.waitFor(`(() => {
      const cam = document.querySelector('.drf-entry-camera')
      if (!cam) return false
      const m = getComputedStyle(cam).transform.match(/matrix\\(([^,]+),/)
      return !!m && parseFloat(m[1]) > 1.2
    })()`, 30)
    const zoomState = await browser.evaluate(`(() => {
      const cam = document.querySelector('.drf-entry-camera')
      if (!cam) return { exists: false, transform: 'none', scale: 1 }
      const t = getComputedStyle(cam).transform
      const m = t.match(/matrix\\(([^,]+),/)
      return { exists: true, transform: t, scale: m ? parseFloat(m[1]) : 1 }
    })()`)
    assert.equal(zoomState.exists, true, 'camera still present mid-zoom')
    assert.ok(zoomState.scale > 1.2, `camera zooms forward during launch (scale=${zoomState.scale}, transform=${zoomState.transform})`)

    await browser.waitFor(`!${entryDialog} && document.querySelector('.drf-ui')?.dataset.viewMode === 'immersive'`, 60)
    await browser.waitFor(`['ready','unavailable'].includes(document.querySelector('[data-scene-root]')?.dataset.sceneStatus)`, 180)
    await browser.frames()
    if (captureDir) await saveShot('seq-1440-pt-06-destination', false)

    // Captura dedicada dos frames 4 (verde no semáforo + fundo verde) e 5 (meio do zoom desembocando na garagem)
    // sem corrida com a latência do Page.captureScreenshot.
    if (captureDir) {
      for (const [shotName, targetMs] of [['seq-1440-pt-04-green', 240], ['seq-1440-pt-05-zoom', 660]]) {
        await clearVisit()
        await browser.load('/?lang=pt')
        await waitRedReady()
        await browser.click('[data-entry-action="immersive"]')
        await browser.waitFor(`document.querySelector('.drf-entry')?.dataset.phase === 'launching'`, 30)
        await browser.evaluate(`(() => {
          for (const anim of document.getAnimations()) {
            if (!anim.effect?.target?.closest?.('.drf-entry')) continue
            anim.pause()
            anim.currentTime = ${targetMs}
          }
          return true
        })()`)
        await saveShot(shotName, false)
        await browser.waitFor(`!${entryDialog}`, 60)
      }
    }

    assert.equal(await browser.evaluate(`localStorage.getItem('drf-engineering.entry.v1')`), 'immersive')
    assert.equal(await browser.evaluate(`localStorage.getItem('drf-engineering.quality.v1')`), null, 'quality stays Auto (no override)')

    await browser.click('.drf-gear-control > summary')
    await browser.waitFor(`document.querySelector('.drf-gear-control')?.open === true`, 40)
    assert.equal(await browser.evaluate(`document.querySelector('#drf-audio-toggle')?.getAttribute('aria-pressed')`), 'false', 'audio stays OFF')
    assert.equal(await browser.evaluate(`document.querySelector('input[name="drf-quality"][value="auto"]')?.checked`), true, 'quality stays Auto')
    await browser.key('Escape')

    // 2ª visita após escolher garagem pula a tela de entrada.
    await browser.load('/')
    assert.equal(await hasEntry(), false, 'second visit after choosing garage skips entry screen')
    assert.equal(await browser.evaluate(`document.querySelector('.drf-ui')?.dataset.viewMode`), 'immersive')

    // 2. Clique DURANTE a sequência das vermelhas pula direto pro verde + Focus trap + Enter -> Recruiter no topo!
    await clearVisit()
    await browser.load('/?lang=pt')
    assert.equal(await hasEntry(), true)

    // Focus trap: Tab -> 2º botão, Tab -> volta pro 1º, Shift+Tab -> 2º, Shift+Tab -> 1º.
    await sendTab(false)
    assert.equal(await browser.evaluate(`document.activeElement?.getAttribute('data-entry-action')`), 'immersive')
    await sendTab(false)
    assert.equal(await browser.evaluate(`document.activeElement?.getAttribute('data-entry-action')`), 'recruiter')
    await sendTab(true)
    assert.equal(await browser.evaluate(`document.activeElement?.getAttribute('data-entry-action')`), 'immersive')
    await sendTab(true)
    assert.equal(await browser.evaluate(`document.activeElement?.getAttribute('data-entry-action')`), 'recruiter')

    // Aperta Enter ainda durante o arming (sem esperar os 2s das vermelhas!): pula direto pro verde.
    const phaseBeforeEnter = await browser.evaluate(`document.querySelector('.drf-entry')?.dataset.phase`)
    assert.equal(phaseBeforeEnter, 'arming', 'clicking/pressing Enter interrupts red arming sequence')
    await sendEnter()
    await sleep(160)
    const earlyGreen = await browser.evaluate(`({
      phase: document.querySelector('.drf-entry')?.dataset.phase,
      signal: document.querySelector('.drf-entry')?.dataset.signal,
      litRedCount: document.querySelectorAll('.drf-lamp-red[data-lit="true"]').length,
      litGreenCount: document.querySelectorAll('.drf-lamp-green[data-lit="true"]').length,
      targetMode: document.querySelector('.drf-entry')?.dataset.targetMode,
    })`)
    assert.equal(earlyGreen.phase, 'launching')
    assert.equal(earlyGreen.signal, 'green')
    assert.equal(earlyGreen.litRedCount, 0)
    assert.equal(earlyGreen.litGreenCount, 5)
    assert.equal(earlyGreen.targetMode, 'recruiter')

    await browser.waitFor(`!${entryDialog} && document.querySelector('.drf-ui')?.dataset.viewMode === 'recruiter'`, 60)
    await sleep(150)
    const recruiterState = await browser.evaluate(`(() => {
      const h1 = document.querySelector('#drf-recruiter-title')
      const header = document.querySelector('.drf-header')
      return {
        scrollY: window.scrollY,
        h1Visible: h1.getBoundingClientRect().top >= header.getBoundingClientRect().bottom - 1,
        entrySaved: localStorage.getItem('drf-engineering.entry.v1'),
      }
    })()`)
    assert.ok(recruiterState.scrollY <= 2, `Recruiter opens at top (scrollY=${recruiterState.scrollY})`)
    assert.equal(recruiterState.h1Visible, true)
    assert.equal(recruiterState.entrySaved, 'recruiter')

    // 2ª visita em / vai direto ao Recruiter Mode sem mostrar tela de entrada; topo troca para garagem.
    await browser.load('/')
    assert.equal(await hasEntry(), false, 'second visit skips entry screen')
    assert.equal(await browser.evaluate(`document.querySelector('.drf-ui')?.dataset.viewMode`), 'recruiter')
    await browser.click('#drf-return-garage')
    await browser.waitFor(`document.querySelector('.drf-ui')?.dataset.viewMode === 'immersive'`, 60)

    // 3. Esc na tela de entrada -> verde -> transição -> Explorar a garagem.
    await clearVisit()
    await browser.load('/')
    assert.equal(await hasEntry(), true)
    await browser.key('Escape')
    await sleep(160)
    assert.equal(await browser.evaluate(`document.querySelector('.drf-entry')?.dataset.signal`), 'green', 'Escape triggers green start transition')
    await browser.waitFor(`!${entryDialog} && document.querySelector('.drf-ui')?.dataset.viewMode === 'immersive'`, 60)
    assert.equal(await browser.evaluate(`localStorage.getItem('drf-engineering.entry.v1')`), 'immersive')

    // 4. URLs com ?mode=recruiter, ?mode=immersive ou hash de projeto PULAM a tela mesmo sem storage.
    for (const [path, expectedMode] of [
      ['/?mode=recruiter', 'recruiter'],
      ['/?mode=immersive', 'immersive'],
      ['/#garage/atleta-hibrido', 'immersive'],
    ]) {
      await clearVisit()
      await browser.load(path)
      assert.equal(await hasEntry(), false, `${path} skips entry screen`)
      assert.equal(await browser.evaluate(`document.querySelector('.drf-ui')?.dataset.viewMode`), expectedMode)
    }

    // 5. Reduced motion: ZERO transform/scale/translate tanto no arming quanto na transição verde pós-clique!
    await browser.viewport(390, 844, true)
    await clearVisit()
    await browser.load('/?lang=pt', { reduced: true })
    assert.equal(await hasEntry(), true)
    assert.equal(await browser.evaluate(`document.querySelector('.drf-entry')?.dataset.reducedMotion`), 'true')
    await waitRedReady()
    const reducedIdle = await checkReducedTransforms()
    assert.deepEqual(reducedIdle.badAnims, [], `reduced motion arming has zero transform animations: ${JSON.stringify(reducedIdle.badAnims)}`)
    assert.deepEqual(reducedIdle.transformedEls, [], `reduced motion arming has zero transformed elements: ${JSON.stringify(reducedIdle.transformedEls)}`)
    assert.deepEqual(await checkLayout(), { overflow: false, stageInside: true, targetsOk: true, textFits: true, buttonCount: 2 })
    await saveShot('entry-390-pt-reduced', false)

    // Dispara transição no reduced motion e verifica no meio dela que há verde + ZERO transform/scale!
    await browser.click('[data-entry-action="recruiter"]')
    await sleep(260)
    const reducedLaunch = await browser.evaluate(`({
      phase: document.querySelector('.drf-entry')?.dataset.phase,
      signal: document.querySelector('.drf-entry')?.dataset.signal,
      litGreenCount: document.querySelectorAll('.drf-lamp-green[data-lit="true"]').length,
    })`)
    assert.equal(reducedLaunch.phase, 'launching')
    assert.equal(reducedLaunch.signal, 'green')
    assert.equal(reducedLaunch.litGreenCount, 5)
    const reducedLaunchTransforms = await checkReducedTransforms()
    assert.deepEqual(reducedLaunchTransforms.badAnims, [], `reduced motion launch has zero transform/scale animations: ${JSON.stringify(reducedLaunchTransforms.badAnims)}`)
    assert.deepEqual(reducedLaunchTransforms.transformedEls, [], `reduced motion launch has zero transformed elements: ${JSON.stringify(reducedLaunchTransforms.transformedEls)}`)
    assert.deepEqual(await checkNoFastColorFlicker(), [], 'reduced motion launch has no <333ms color flicker')

    await browser.waitFor(`!${entryDialog} && document.querySelector('.drf-ui')?.dataset.viewMode === 'recruiter'`, 60)

    // 6. Dica "Esc" oculta em tela estreita (<= 760px) / toque + matriz PT/EN em 1440/390/320.
    const matrix = [
      [1440, 900, false, 'en', false, 'entry-1440-en', true],
      [760, 900, false, 'pt', false, null, false],
      [390, 844, true, 'pt', false, 'entry-390-pt', false],
      [390, 844, true, 'en', false, 'entry-390-en', false],
      [320, 640, true, 'pt', false, 'entry-320-pt', false],
      [320, 640, true, 'en', false, 'entry-320-en', false],
    ]
    for (const [width, height, mobile, locale, reduced, shotName, expectEscVisible] of matrix) {
      await browser.viewport(width, height, mobile)
      await clearVisit()
      await browser.load(`/?lang=${locale}`, { reduced })
      assert.equal(await hasEntry(), true, `entry screen visible at ${width}/${locale}`)
      await waitRedReady()
      const info = await browser.evaluate(`(() => {
        const escHint = document.querySelector('.drf-entry-esc-hint')
        return {
          lang: document.querySelector('.drf-entry')?.getAttribute('lang'),
          first: document.querySelector('[data-entry-action="recruiter"] .drf-entry-choice-label')?.textContent?.trim(),
          second: document.querySelector('[data-entry-action="immersive"] .drf-entry-choice-label')?.textContent?.trim(),
          escVisible: escHint ? getComputedStyle(escHint).display !== 'none' : false,
        }
      })()`)
      assert.equal(info.lang, locale)
      assert.equal(info.first, entryLabels[locale].summaryTitle)
      assert.equal(info.second, entryLabels[locale].garageTitle)
      assert.equal(info.escVisible, expectEscVisible, `Esc hint visibility at ${width}px (mobile=${mobile})`)
      assert.deepEqual(
        await checkLayout(),
        { overflow: false, stageInside: true, targetsOk: true, textFits: true, buttonCount: 2 },
        `layout fits with >=44px targets and no overflow at ${width}/${locale}`,
      )
      if (shotName) await saveShot(shotName, false)
    }

    assert.deepEqual(browser.errors, [], 'no console or network errors in main flow')
  } finally {
    browser.close()
  }

  // 7. Storage bloqueado no navegador real: nunca quebra, mostra a tela, clicar faz verde -> Recruiter sem erros.
  const blockedBrowser = await openBrowser(base)
  try {
    await blockedBrowser.viewport(1440, 900, false)
    await blockedBrowser.command('Page.addScriptToEvaluateOnNewDocument', {
      source: 'Object.defineProperty(window, "localStorage", { get() { throw new DOMException("Blocked", "SecurityError") } })',
    })
    await blockedBrowser.load('/?lang=pt')
    assert.equal(await blockedBrowser.evaluate(`!!${entryDialog}`), true, 'blocked storage still shows entry screen')
    await blockedBrowser.click('[data-entry-action="recruiter"]')
    await sleep(160)
    assert.equal(await blockedBrowser.evaluate(`document.querySelector('.drf-entry')?.dataset.signal`), 'green')
    await blockedBrowser.waitFor(`!${entryDialog} && document.querySelector('.drf-ui')?.dataset.viewMode === 'recruiter'`, 60)
    assert.deepEqual(blockedBrowser.errors, [], 'blocked storage produces zero console errors')
  } finally {
    blockedBrowser.close()
  }
})
