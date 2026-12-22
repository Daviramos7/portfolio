// M31 / M31b / M31c v2: tela de entrada como semáforo de largada + arrancada em câmera de perseguição (DRF-01 de traseira).
// Garante: 1ª visita apenas, 5 luzes vermelhas acendendo + fundo vermelho progressivo, clique (inclusive durante as
// vermelhas) -> verde + fundo verde + DRF-01 visto de traseira baixo e centralizado + pista em perspectiva correndo
// + rastro ciano curto + pórtico crescendo e saindo pelo topo da tela -> destino correto (carro aparece só no verde e
// some no destino), reduced motion só com cor/opacidade (sem transform/scale e sem arrancada), WCAG 2.3.1 (nenhuma
// animação com período < 333 ms alternando cor), dica Esc oculta em <= 760px / <= 500px height / pointer: coarse,
// foco/teclado/Esc, URL skip, storage bloqueado, áudio OFF, PT/EN e sem overflow em 1440×900 / 390×844 / 844×390 / 320×640.
// Sincronização baseada em estado/evento (MutationObserver + Web Animations finished + rAF in-page), sem sleeps fixos.
// Defina DRF_M31_CAPTURE_DIR ou --capture-dir=<pasta> para salvar os quadros da sequência da M31c v2.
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

// Script in-page que acompanha a progressão das luzes vermelhas desde o primeiro frame sem depender de polling CDP.
const redTrackerInstallScript = `(() => {
  const state = { lightsSeen: [], earlyOpacity: null, samples: [] }
  window.__drfRedTrack = state
  let attached = null
  const record = () => {
    const entry = document.querySelector('.drf-entry')
    if (!entry) return
    const n = Number(entry.dataset.redLights ?? 0)
    const wash = entry.querySelector('.drf-entry-wash-red')
    const opacity = wash ? parseFloat(getComputedStyle(wash).opacity) : 0
    if (n > 0 && state.lightsSeen[state.lightsSeen.length - 1] !== n) {
      state.lightsSeen.push(n)
      state.samples.push({ redLights: n, opacity })
      if (state.earlyOpacity === null && n <= 2) {
        state.earlyOpacity = opacity
      }
    }
  }
  const attach = () => {
    const entry = document.querySelector('.drf-entry')
    if (!entry || entry === attached) return
    attached = entry
    record()
    const obs = new MutationObserver(record)
    obs.observe(entry, { attributes: true, attributeFilter: ['data-red-lights', 'data-phase'] })
  }
  const rootObs = new MutationObserver(attach)
  const start = () => {
    attach()
    if (document.documentElement) {
      rootObs.observe(document.documentElement, { childList: true, subtree: true })
    }
  }
  if (document.documentElement) start()
  else document.addEventListener('DOMContentLoaded', start, { once: true })
})()`

// Expressão reutilizável dentro do browser para checar violações WCAG 2.3.1 (< 333ms alternando cor/luz).
const flickerCheckFnSrc = `function checkFlickerInPage() {
  const violations = []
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
  for (const el of document.querySelectorAll('.drf-entry-wash, .drf-lamp')) {
    const durations = getComputedStyle(el).transitionDuration
      .split(',')
      .map(raw => raw.trim().endsWith('ms') ? parseFloat(raw) : parseFloat(raw) * 1000)
      .filter(n => !Number.isNaN(n) && n > 0)
    for (const d of durations) {
      if (d < 333) violations.push({ kind: 'transition', className: el.className, duration: d })
    }
  }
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
}`

const reducedTransformsFnSrc = `function checkReducedTransformsInPage() {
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
}`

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

test('entry screen in browser: start lights, green launch with DRF-01 silhouette, safe timings, reduced motion, Esc hint, URL skip, blocked storage, PT/EN, 1440/390/844x390/320', { timeout: 300000 }, async () => {
  const captureDir = process.env.DRF_M31_CAPTURE_DIR
    ?? process.argv.find(arg => arg.startsWith('--capture-dir='))?.slice('--capture-dir='.length)
  if (captureDir) await mkdir(captureDir, { recursive: true })

  const browser = await openBrowser(base)
  await browser.command('Page.addScriptToEvaluateOnNewDocument', { source: redTrackerInstallScript })

  const entryDialog = `document.querySelector('.drf-entry-stage[role="dialog"][aria-modal="true"]')`
  const clearVisit = () => browser.evaluate(`(() => {
    localStorage.removeItem('drf-engineering.entry.v1')
    localStorage.removeItem('drf-engineering.preferences.v1')
    return true
  })()`)
  const hasEntry = () => browser.evaluate(`!!${entryDialog}`)

  // Aguarda data-phase="ready" via MutationObserver e o término real das transições CSS das luzes/lavagem (sem sleep fixo).
  const waitRedReady = async (timeoutMs = 15000) => {
    const ok = await browser.evaluate(`new Promise(resolve => {
      const deadline = setTimeout(() => resolve(false), ${timeoutMs})
      const finish = async () => {
        const entry = document.querySelector('.drf-entry')
        if (!entry) { clearTimeout(deadline); resolve(false); return }
        const settle = async () => {
          const targets = [entry.querySelector('.drf-entry-wash-red'), ...entry.querySelectorAll('.drf-lamp-red')].filter(Boolean)
          const anims = document.getAnimations().filter(a => targets.includes(a.effect?.target))
          if (anims.length > 0) await Promise.allSettled(anims.map(a => a.finished))
          await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
          clearTimeout(deadline)
          resolve(true)
        }
        if (entry.dataset.phase === 'ready') {
          settle()
          return
        }
        const obs = new MutationObserver(() => {
          if (entry.dataset.phase === 'ready') {
            obs.disconnect()
            settle()
          }
        })
        obs.observe(entry, { attributes: true, attributeFilter: ['data-phase'] })
      }
      finish()
    })`)
    assert.equal(ok, true, 'entry screen reached ready phase with settled red lights')
  }

  // Observa a transição de launching inteira in-page (MutationObserver + rAF) para não disputar tempo com latência de IPC CDP.
  const startLaunchObserver = async (targetBrowser, { expectedMode, expectReduced = false, timeoutMs = 15000 }) => {
    await targetBrowser.evaluate(`(() => {
      ${flickerCheckFnSrc}
      ${reducedTransformsFnSrc}
      const report = {
        sawLaunching: false,
        phase: null,
        signal: null,
        targetMode: null,
        launchCarAttr: null,
        litRedCount: -1,
        litGreenCount: -1,
        maxGreenWashOpacity: 0,
        maxCameraScale: 1,
        gantryFirstTop: null,
        gantryFirstBottom: null,
        gantryMinTop: Infinity,
        gantryMinBottom: Infinity,
        carSeen: false,
        carView: null,
        carLoaded: false,
        roadSeen: false,
        trailSeen: false,
        entryCanvasCount: 0,
        carMaxCenterOffsetPx: 0,
        carMinTop: Infinity,
        carMaxBottom: -Infinity,
        carMinScale: Infinity,
        carMaxScale: -Infinity,
        carMaxOpacity: 0,
        carFrames: 0,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        framesObserved: 0,
        flickerViolations: [],
        reducedBadAnims: [],
        reducedTransformedEls: [],
        closedCleanly: false,
        destinationMode: null,
        carAfterClose: false,
        launchLayerAfterClose: false,
      }

      const captureSample = (entry) => {
        report.framesObserved++
        const wash = entry.querySelector('.drf-entry-wash-green')
        if (wash) {
          const op = parseFloat(getComputedStyle(wash).opacity)
          if (!Number.isNaN(op)) report.maxGreenWashOpacity = Math.max(report.maxGreenWashOpacity, op)
        }
        const cam = entry.querySelector('.drf-entry-camera')
        if (cam) {
          const m = getComputedStyle(cam).transform.match(/matrix\\(([^,]+),/)
          if (m) {
            const s = parseFloat(m[1])
            if (!Number.isNaN(s)) report.maxCameraScale = Math.max(report.maxCameraScale, s)
          }
          const camRect = cam.getBoundingClientRect()
          if (report.gantryFirstTop === null) {
            report.gantryFirstTop = camRect.top
            report.gantryFirstBottom = camRect.bottom
          }
          report.gantryMinTop = Math.min(report.gantryMinTop, camRect.top)
          report.gantryMinBottom = Math.min(report.gantryMinBottom, camRect.bottom)
        }
        const carWrap = entry.querySelector('[data-entry-car="drf01"]')
        const carImg = entry.querySelector('.drf-entry-car')
        if (carWrap && carImg) {
          report.carSeen = true
          report.carView = carWrap.getAttribute('data-car-view')
          if (carImg.complete && carImg.naturalWidth > 0) report.carLoaded = true
          const rect = carWrap.getBoundingClientRect()
          const style = getComputedStyle(carWrap)
          const op = parseFloat(style.opacity)
          const centerX = rect.left + rect.width * 0.5
          report.carMaxCenterOffsetPx = Math.max(report.carMaxCenterOffsetPx, Math.abs(centerX - window.innerWidth * 0.5))
          report.carMinTop = Math.min(report.carMinTop, rect.top)
          report.carMaxBottom = Math.max(report.carMaxBottom, rect.bottom)
          const cm = style.transform.match(/matrix\\(([^,]+),/)
          if (cm) {
            const cs = parseFloat(cm[1])
            if (!Number.isNaN(cs)) {
              report.carMinScale = Math.min(report.carMinScale, cs)
              report.carMaxScale = Math.max(report.carMaxScale, cs)
            }
          }
          if (!Number.isNaN(op)) report.carMaxOpacity = Math.max(report.carMaxOpacity, op)
          report.carFrames++
        }
        if (entry.querySelector('[data-entry-road="active"]')) report.roadSeen = true
        if (entry.querySelector('[data-entry-trail="active"]')) report.trailSeen = true
        report.entryCanvasCount = Math.max(report.entryCanvasCount, entry.querySelectorAll('canvas').length)

        const f = checkFlickerInPage()
        if (f.length > 0 && report.flickerViolations.length === 0) report.flickerViolations = f

        if (${expectReduced ? 'true' : 'false'}) {
          const rt = checkReducedTransformsInPage()
          if (rt.badAnims.length > 0 && report.reducedBadAnims.length === 0) report.reducedBadAnims = rt.badAnims
          if (rt.transformedEls.length > 0 && report.reducedTransformedEls.length === 0) report.reducedTransformedEls = rt.transformedEls
        }
      }

      window.__drfLaunchDone = new Promise(resolve => {
        let done = false
        let rafId = 0
        const finish = () => {
          if (done) return
          done = true
          if (rafId) cancelAnimationFrame(rafId)
          attrObs.disconnect()
          domObs.disconnect()
          clearTimeout(timer)
          requestAnimationFrame(() => {
            report.closedCleanly = !document.querySelector('.drf-entry-stage[role="dialog"][aria-modal="true"]')
            report.destinationMode = document.querySelector('.drf-ui')?.dataset.viewMode ?? null
            report.carAfterClose = !!document.querySelector('[data-entry-car]')
            report.launchLayerAfterClose = !!document.querySelector('[data-entry-launch]')
            resolve(report)
          })
        }

        const timer = setTimeout(finish, ${timeoutMs})

        const tick = () => {
          if (done) return
          const entry = document.querySelector('.drf-entry')
          if (!entry) {
            finish()
            return
          }
          if (entry.dataset.phase === 'launching') {
            captureSample(entry)
          }
          rafId = requestAnimationFrame(tick)
        }

        const onLaunchStart = (entry) => {
          if (report.sawLaunching) return
          report.sawLaunching = true
          report.phase = entry.dataset.phase
          report.signal = entry.dataset.signal
          report.targetMode = entry.dataset.targetMode
          report.launchCarAttr = entry.dataset.launchCar
          report.litRedCount = entry.querySelectorAll('.drf-lamp-red[data-lit="true"]').length
          report.litGreenCount = entry.querySelectorAll('.drf-lamp-green[data-lit="true"]').length
          captureSample(entry)
          rafId = requestAnimationFrame(tick)
        }

        const entryEl = document.querySelector('.drf-entry')
        const attrObs = new MutationObserver(() => {
          const e = document.querySelector('.drf-entry')
          if (e && e.dataset.phase === 'launching') onLaunchStart(e)
        })
        if (entryEl) {
          attrObs.observe(entryEl, { attributes: true, attributeFilter: ['data-phase', 'data-signal', 'data-launch-car'] })
          if (entryEl.dataset.phase === 'launching') onLaunchStart(entryEl)
        }

        const domObs = new MutationObserver(() => {
          const e = document.querySelector('.drf-entry')
          if (!e) {
            const uiMode = document.querySelector('.drf-ui')?.dataset.viewMode
            if (!${JSON.stringify(expectedMode)} || uiMode === ${JSON.stringify(expectedMode)}) {
              finish()
            }
          }
        })
        domObs.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-view-mode'] })
      })
      return true
    })()`)
  }

  const awaitLaunchObserver = (targetBrowser) => targetBrowser.evaluate('window.__drfLaunchDone')

  const saveShot = async (name) => {
    if (!captureDir) return
    await browser.frames()
    await writeFile(`${captureDir}/${name}.png`, Buffer.from(await browser.screenshot(), 'base64'))
  }

  // Captura sequência determinística de 6–7 quadros da tela de entrada + arrancada em perseguição + destino.
  const captureSequence = async ({ prefix, width, height, mobile, reduced = false, targetAction = 'immersive' }) => {
    if (!captureDir) return
    await browser.viewport(width, height, mobile)
    await clearVisit()
    await browser.load('/?lang=pt', { reduced })

    if (reduced) {
      // Quadro 1 (reduced): início das luzes vermelhas
      await browser.evaluate(`new Promise(resolve => {
        const check = () => Number(document.querySelector('.drf-entry')?.dataset.redLights ?? 0) >= 1
        if (check()) return resolve(true)
        const obs = new MutationObserver(() => { if (check()) { obs.disconnect(); resolve(true) } })
        const entry = document.querySelector('.drf-entry')
        if (entry) obs.observe(entry, { attributes: true, attributeFilter: ['data-red-lights'] })
        setTimeout(() => { obs.disconnect(); resolve(false) }, 10000)
      })`)
      await saveShot(`${prefix}-01-red-start`)
      await waitRedReady()
      await saveShot(`${prefix}-02-red-all`)
    } else {
      // Quadro 1: todas as 5 luzes vermelhas acesas (ready, sem carro)
      await waitRedReady()
      await saveShot(`${prefix}-01-red-all`)
    }

    // Quadros da transição verde (pausados em tempos determinísticos para o screenshot):
    const stages = reduced
      ? [
          ['03-green-fade-early', 180],
          ['04-green-fade-mid', 440],
          ['05-green-crossfade', 680],
        ]
      : [
          ['02-green-standstill', 180],
          ['03-launch-start', 330],
          ['04-gantry-approach', 465],
          ['05-gantry-overhead', 575],
          ['06-gantry-exit-top', 705],
        ]

    for (const [stageName, targetMs] of stages) {
      await clearVisit()
      await browser.load('/?lang=pt', { reduced })
      await waitRedReady()
      await browser.click(`[data-entry-action="${targetAction}"]`)
      await browser.evaluate(`new Promise(resolve => {
        const entry = document.querySelector('.drf-entry')
        if (!entry || entry.dataset.phase === 'launching') return resolve(true)
        const obs = new MutationObserver(() => {
          if (entry.dataset.phase === 'launching') { obs.disconnect(); resolve(true) }
        })
        obs.observe(entry, { attributes: true, attributeFilter: ['data-phase'] })
        setTimeout(() => { obs.disconnect(); resolve(false) }, 5000)
      })`)
      await browser.evaluate(`(() => {
        for (const anim of document.getAnimations()) {
          if (!anim.effect?.target?.closest?.('.drf-entry')) continue
          anim.pause()
          anim.currentTime = ${targetMs}
        }
        return true
      })()`)
      await browser.evaluate(`new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))`)
      await writeFile(`${captureDir}/${prefix}-${stageName}.png`, Buffer.from(await browser.screenshot(), 'base64'))
      await browser.waitFor(`!${entryDialog}`, 150)
    }

    // Quadro final: destino aberto após a transição real.
    await clearVisit()
    await browser.load('/?lang=pt', { reduced })
    await waitRedReady()
    await browser.click(`[data-entry-action="${targetAction}"]`)
    await browser.waitFor(`!${entryDialog} && document.querySelector('.drf-ui')?.dataset.viewMode === ${JSON.stringify(targetAction)}`, 150)
    if (targetAction === 'immersive') {
      await browser.waitFor(`['ready','unavailable'].includes(document.querySelector('[data-scene-root]')?.dataset.sceneStatus)`, 240)
    }
    const lastIdx = reduced ? '06-destination' : '07-destination'
    await saveShot(`${prefix}-${lastIdx}`)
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

  const checkNoFastColorFlicker = () => browser.evaluate(`(() => { ${flickerCheckFnSrc}; return checkFlickerInPage() })()`)
  const checkReducedTransforms = () => browser.evaluate(`(() => { ${reducedTransformsFnSrc}; return checkReducedTransformsInPage() })()`)

  const sendTab = async (shift = false) => {
    await browser.command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, ...(shift ? { modifiers: 8 } : {}) })
    await browser.command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, ...(shift ? { modifiers: 8 } : {}) })
  }

  const sendEnter = async () => {
    await browser.command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r', unmodifiedText: '\r' })
    await browser.command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
  }

  try {
    // 1. 1440×900 PT — 5 luzes vermelhas progressivas (sem silhueta ainda) + clique -> verde + arrancada DRF-01 + zoom -> garagem.
    await browser.viewport(1440, 900, false)
    await browser.load('/?lang=pt')
    assert.equal(await hasEntry(), true, 'entry screen appears on first visit to /')

    const initial = await browser.evaluate(`(() => {
      const first = document.querySelector('[data-entry-action="recruiter"]')
      const second = document.querySelector('[data-entry-action="immersive"]')
      const redLamps = [...document.querySelectorAll('.drf-lamp-red')]
      const greenLamps = [...document.querySelectorAll('.drf-lamp-green')]
      const escHint = document.querySelector('.drf-entry-esc-hint')
      const entry = document.querySelector('.drf-entry')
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
        launchCarBeforeGreen: entry?.dataset.launchCar,
        carPresentBeforeGreen: !!document.querySelector('[data-entry-car]'),
        entryCanvasCount: entry ? entry.querySelectorAll('canvas').length : -1,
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
    assert.equal(initial.launchCarBeforeGreen, 'none', 'launch car is inactive before green')
    assert.equal(initial.carPresentBeforeGreen, false, 'DRF-01 silhouette is not rendered before green')
    assert.equal(initial.entryCanvasCount, 0, 'entry screen renders no WebGL canvas')
    assert.deepEqual(await checkNoFastColorFlicker(), [], 'no <333ms color-flicker animations during arming')

    // Espera estado ready via evento (sem sleep fixo) e valida progressão real 1 -> 5 gravada pelo MutationObserver.
    await waitRedReady()
    const redSummary = await browser.evaluate(`({
      track: window.__drfRedTrack,
      phase: document.querySelector('.drf-entry')?.dataset.phase,
      redLights: Number(document.querySelector('.drf-entry')?.dataset.redLights),
      litRedCount: document.querySelectorAll('.drf-lamp-red[data-lit="true"]').length,
      litGreenCount: document.querySelectorAll('.drf-lamp-green[data-lit="true"]').length,
      redOpacity: parseFloat(getComputedStyle(document.querySelector('.drf-entry-wash-red')).opacity),
      launchCarAtReady: document.querySelector('.drf-entry')?.dataset.launchCar,
      carPresentAtReady: !!document.querySelector('[data-entry-car]'),
    })`)

    assert.equal(redSummary.phase, 'ready')
    assert.equal(redSummary.redLights, 5)
    assert.deepEqual(redSummary.track.lightsSeen, [1, 2, 3, 4, 5], `red lights lit progressively 1..5 (got ${JSON.stringify(redSummary.track.lightsSeen)})`)
    assert.equal(redSummary.litRedCount, 5, 'all 5 red lights lit at end of arming')
    assert.equal(redSummary.litGreenCount, 0, 'green lights remain off before click')
    assert.ok(
      redSummary.track.earlyOpacity !== null && redSummary.redOpacity > redSummary.track.earlyOpacity && redSummary.redOpacity >= 0.9,
      `red backdrop intensified (${redSummary.track.earlyOpacity} -> ${redSummary.redOpacity})`,
    )
    assert.equal(redSummary.launchCarAtReady, 'none', 'launch car stays inactive in ready phase')
    assert.equal(redSummary.carPresentAtReady, false, 'DRF-01 silhouette stays absent until green')
    assert.deepEqual(await checkLayout(), { overflow: false, stageInside: true, targetsOk: true, textFits: true, buttonCount: 2 })

    // Clique em "Explorar a garagem" -> observação in-page completa (sem corrida com latência CDP).
    await startLaunchObserver(browser, { expectedMode: 'immersive', expectReduced: false })
    await browser.click('[data-entry-action="immersive"]')
    const garageLaunch = await awaitLaunchObserver(browser)

    assert.equal(garageLaunch.sawLaunching, true, 'entry screen holds transition during launch')
    assert.equal(garageLaunch.phase, 'launching')
    assert.equal(garageLaunch.signal, 'green')
    assert.equal(garageLaunch.launchCarAttr, 'active', 'launch car activates on green')
    assert.equal(garageLaunch.litRedCount, 0, 'red lights turn off when green lights turn on')
    assert.equal(garageLaunch.litGreenCount, 5, 'all 5 green lights turn on after click')
    assert.ok(garageLaunch.maxGreenWashOpacity > 0.35, `green backdrop rises after click (max=${garageLaunch.maxGreenWashOpacity})`)
    assert.ok(garageLaunch.maxCameraScale > 1.8, `gantry grows approaching camera during launch (maxScale=${garageLaunch.maxCameraScale})`)
    assert.ok(
      garageLaunch.gantryFirstTop !== null && garageLaunch.gantryMinTop < garageLaunch.gantryFirstTop - 80,
      `gantry rises upward as car passes underneath (firstTop=${garageLaunch.gantryFirstTop}, minTop=${garageLaunch.gantryMinTop})`,
    )
    assert.ok(
      garageLaunch.gantryMinBottom < 0,
      `gantry exits through the top of the viewport during launch (minBottom=${garageLaunch.gantryMinBottom})`,
    )
    assert.equal(garageLaunch.carSeen, true, 'DRF-01 rear silhouette appears on green launch')
    assert.equal(garageLaunch.carView, 'rear', 'DRF-01 uses rear chase view')
    assert.equal(garageLaunch.carLoaded, true, 'DRF-01 inline SVG silhouette renders immediately with naturalWidth > 0')
    assert.equal(garageLaunch.roadSeen, true, 'perspective track lines animate during launch')
    assert.equal(garageLaunch.trailSeen, true, 'short cyan rear trail renders with DRF-01')
    assert.equal(garageLaunch.entryCanvasCount, 0, 'entry screen never mounts WebGL canvas during launch')
    assert.ok(garageLaunch.carMaxOpacity > 0.5, `DRF-01 rear silhouette becomes clearly visible (maxOpacity=${garageLaunch.carMaxOpacity})`)
    assert.ok(
      garageLaunch.carMaxCenterOffsetPx <= 4,
      `DRF-01 stays centered in chase camera (maxCenterOffsetPx=${garageLaunch.carMaxCenterOffsetPx})`,
    )
    assert.ok(
      garageLaunch.carMinTop >= 0 && garageLaunch.carMaxBottom <= garageLaunch.viewportHeight + 2,
      `DRF-01 stays unclipped inside viewport (minTop=${garageLaunch.carMinTop}, maxBottom=${garageLaunch.carMaxBottom}, vh=${garageLaunch.viewportHeight})`,
    )
    assert.ok(
      garageLaunch.carMinTop >= garageLaunch.viewportHeight * 0.32,
      `DRF-01 stays low in frame while chase camera follows (minTop=${garageLaunch.carMinTop}, vh=${garageLaunch.viewportHeight})`,
    )
    assert.deepEqual(garageLaunch.flickerViolations, [], 'no <333ms color-flicker animations during launch')
    assert.equal(garageLaunch.closedCleanly, true, 'entry dialog closes at end of launch')
    assert.equal(garageLaunch.destinationMode, 'immersive', 'arrives in immersive garage mode')
    assert.equal(garageLaunch.carAfterClose, false, 'DRF-01 silhouette disappears at destination')
    assert.equal(garageLaunch.launchLayerAfterClose, false, 'launch layer disappears at destination')

    await browser.waitFor(`['ready','unavailable'].includes(document.querySelector('[data-scene-root]')?.dataset.sceneStatus)`, 240)

    assert.equal(await browser.evaluate(`localStorage.getItem('drf-engineering.entry.v1')`), 'immersive')
    assert.equal(await browser.evaluate(`localStorage.getItem('drf-engineering.quality.v1')`), null, 'quality stays Auto (no override)')

    await browser.click('.drf-gear-control > summary')
    await browser.waitFor(`document.querySelector('.drf-gear-control')?.open === true`, 60)
    assert.equal(await browser.evaluate(`document.querySelector('#drf-audio-toggle')?.getAttribute('aria-pressed')`), 'false', 'audio stays OFF')
    assert.equal(await browser.evaluate(`document.querySelector('input[name="drf-quality"][value="auto"]')?.checked`), true, 'quality stays Auto')
    await browser.key('Escape')

    // 2ª visita após escolher garagem pula a tela de entrada.
    await browser.load('/')
    assert.equal(await hasEntry(), false, 'second visit after choosing garage skips entry screen')
    assert.equal(await browser.evaluate(`document.querySelector('.drf-ui')?.dataset.viewMode`), 'immersive')

    // 2. Focus trap (Tab / Shift+Tab).
    await clearVisit()
    await browser.load('/?lang=pt')
    assert.equal(await hasEntry(), true)
    await sendTab(false)
    assert.equal(await browser.evaluate(`document.activeElement?.getAttribute('data-entry-action')`), 'immersive')
    await sendTab(false)
    assert.equal(await browser.evaluate(`document.activeElement?.getAttribute('data-entry-action')`), 'recruiter')
    await sendTab(true)
    assert.equal(await browser.evaluate(`document.activeElement?.getAttribute('data-entry-action')`), 'immersive')
    await sendTab(true)
    assert.equal(await browser.evaluate(`document.activeElement?.getAttribute('data-entry-action')`), 'recruiter')

    // 3. Clique/Enter DURANTE a sequência das vermelhas (arming) pula direto pro verde + arrancada -> Recruiter no topo!
    // Recarrega sem round-trips extras antes para garantir que ainda está em arming mesmo sob carga pesada de CPU.
    await clearVisit()
    await browser.load('/?lang=pt')
    const phaseBeforeEnter = await browser.evaluate(`document.querySelector('.drf-entry')?.dataset.phase`)
    assert.equal(phaseBeforeEnter, 'arming', 'pressing Enter immediately interrupts red arming sequence')

    await startLaunchObserver(browser, { expectedMode: 'recruiter', expectReduced: false })
    await sendEnter()
    const recruiterLaunch = await awaitLaunchObserver(browser)

    assert.equal(recruiterLaunch.sawLaunching, true)
    assert.equal(recruiterLaunch.phase, 'launching')
    assert.equal(recruiterLaunch.signal, 'green')
    assert.equal(recruiterLaunch.launchCarAttr, 'active')
    assert.equal(recruiterLaunch.carSeen, true, 'DRF-01 silhouette launches on recruiter choice too')
    assert.equal(recruiterLaunch.litRedCount, 0)
    assert.equal(recruiterLaunch.litGreenCount, 5)
    assert.equal(recruiterLaunch.targetMode, 'recruiter')
    assert.equal(recruiterLaunch.closedCleanly, true)
    assert.equal(recruiterLaunch.destinationMode, 'recruiter')
    assert.equal(recruiterLaunch.carAfterClose, false, 'DRF-01 silhouette disappears in Recruiter destination')

    await browser.waitFor(`(() => {
      const h1 = document.querySelector('#drf-recruiter-title')
      const header = document.querySelector('.drf-header')
      return !!h1 && !!header && h1.getBoundingClientRect().top >= header.getBoundingClientRect().bottom - 1
    })()`, 100)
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
    await browser.waitFor(`document.querySelector('.drf-ui')?.dataset.viewMode === 'immersive'`, 100)

    // 4. Esc na tela de entrada -> verde -> transição -> Explorar a garagem.
    await clearVisit()
    await browser.load('/')
    assert.equal(await hasEntry(), true)
    await startLaunchObserver(browser, { expectedMode: 'immersive', expectReduced: false })
    await browser.key('Escape')
    const escLaunch = await awaitLaunchObserver(browser)
    assert.equal(escLaunch.sawLaunching, true)
    assert.equal(escLaunch.signal, 'green', 'Escape triggers green start transition')
    assert.equal(escLaunch.closedCleanly, true)
    assert.equal(escLaunch.destinationMode, 'immersive')
    assert.equal(await browser.evaluate(`localStorage.getItem('drf-engineering.entry.v1')`), 'immersive')

    // 5. URLs com ?mode=recruiter, ?mode=immersive ou hash de projeto PULAM a tela mesmo sem storage.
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

    // 6. Reduced motion: ZERO transform/scale/translate E ZERO arrancada do carro no arming, ready e launching!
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

    await startLaunchObserver(browser, { expectedMode: 'recruiter', expectReduced: true })
    await browser.click('[data-entry-action="recruiter"]')
    const reducedLaunch = await awaitLaunchObserver(browser)

    assert.equal(reducedLaunch.sawLaunching, true)
    assert.equal(reducedLaunch.phase, 'launching')
    assert.equal(reducedLaunch.signal, 'green')
    assert.equal(reducedLaunch.litGreenCount, 5)
    assert.equal(reducedLaunch.launchCarAttr, 'none', 'reduced motion keeps launch car inactive')
    assert.equal(reducedLaunch.carSeen, false, 'reduced motion never renders DRF-01 silhouette during launch')
    assert.equal(reducedLaunch.roadSeen, false, 'reduced motion never renders moving perspective road during launch')
    assert.equal(reducedLaunch.trailSeen, false, 'reduced motion never renders rear trail during launch')
    assert.deepEqual(reducedLaunch.reducedBadAnims, [], `reduced motion launch has zero transform/scale animations: ${JSON.stringify(reducedLaunch.reducedBadAnims)}`)
    assert.deepEqual(reducedLaunch.reducedTransformedEls, [], `reduced motion launch has zero transformed elements: ${JSON.stringify(reducedLaunch.reducedTransformedEls)}`)
    assert.deepEqual(reducedLaunch.flickerViolations, [], 'reduced motion launch has no <333ms color flicker')
    assert.equal(reducedLaunch.closedCleanly, true)
    assert.equal(reducedLaunch.destinationMode, 'recruiter')

    // 7. Dica "Esc" oculta em tela estreita (<= 760px) / toque + matriz PT/EN em 1440/390/844×390/320.
    const matrix = [
      [1440, 900, false, 'en', false, true],
      [760, 900, false, 'pt', false, false],
      [844, 390, true, 'pt', false, false],
      [390, 844, true, 'pt', false, false],
      [390, 844, true, 'en', false, false],
      [320, 640, true, 'pt', false, false],
      [320, 640, true, 'en', false, false],
    ]
    for (const [width, height, mobile, locale, reduced, expectEscVisible] of matrix) {
      await browser.viewport(width, height, mobile)
      await clearVisit()
      await browser.load(`/?lang=${locale}`, { reduced })
      assert.equal(await hasEntry(), true, `entry screen visible at ${width}x${height}/${locale}`)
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
      assert.equal(info.escVisible, expectEscVisible, `Esc hint visibility at ${width}x${height} (mobile=${mobile})`)
      assert.deepEqual(
        await checkLayout(),
        { overflow: false, stageInside: true, targetsOk: true, textFits: true, buttonCount: 2 },
        `layout fits with >=44px targets and no overflow at ${width}x${height}/${locale}`,
      )
      // Confere arrancada em câmera de perseguição sem cortar o carro em 844×390 (deitado) e 390×844 (retrato).
      if (locale === 'pt' && !reduced && ((width === 844 && height === 390) || (width === 390 && height === 844))) {
        await startLaunchObserver(browser, { expectedMode: 'immersive', expectReduced: false })
        await browser.click('[data-entry-action="immersive"]')
        const mobileLaunch = await awaitLaunchObserver(browser)
        assert.equal(mobileLaunch.carSeen, true, `rear DRF-01 launches at ${width}x${height}`)
        assert.equal(mobileLaunch.carView, 'rear', `rear view active at ${width}x${height}`)
        assert.ok(
          mobileLaunch.gantryMinBottom < 0,
          `gantry exits through top at ${width}x${height} (minBottom=${mobileLaunch.gantryMinBottom})`,
        )
        assert.ok(
          mobileLaunch.carMaxCenterOffsetPx <= 4,
          `DRF-01 stays centered at ${width}x${height} (offset=${mobileLaunch.carMaxCenterOffsetPx})`,
        )
        assert.ok(
          mobileLaunch.carMinTop >= 0 && mobileLaunch.carMaxBottom <= mobileLaunch.viewportHeight + 2,
          `DRF-01 is not clipped at ${width}x${height} (top=${mobileLaunch.carMinTop}, bottom=${mobileLaunch.carMaxBottom}, vh=${mobileLaunch.viewportHeight})`,
        )
      }
    }

    // 8. Captura opcional da sequência de quadros (1440×900, 390×844, 844×390 + reduced motion).
    if (captureDir) {
      await captureSequence({ prefix: 'seq-1440x900', width: 1440, height: 900, mobile: false, reduced: false, targetAction: 'immersive' })
      await captureSequence({ prefix: 'seq-390x844', width: 390, height: 844, mobile: true, reduced: false, targetAction: 'immersive' })
      await captureSequence({ prefix: 'seq-844x390', width: 844, height: 390, mobile: true, reduced: false, targetAction: 'immersive' })
      await captureSequence({ prefix: 'seq-390x844-reduced', width: 390, height: 844, mobile: true, reduced: true, targetAction: 'recruiter' })
    }

    assert.deepEqual(browser.errors, [], 'no console or network errors in main flow')
  } finally {
    await browser.close()
  }

  // 9. Storage bloqueado no navegador real: nunca quebra, mostra a tela, clicar faz verde + arrancada -> Recruiter sem erros.
  const blockedBrowser = await openBrowser(base)
  try {
    await blockedBrowser.viewport(1440, 900, false)
    await blockedBrowser.command('Page.addScriptToEvaluateOnNewDocument', {
      source: 'Object.defineProperty(window, "localStorage", { get() { throw new DOMException("Blocked", "SecurityError") } })',
    })
    await blockedBrowser.load('/?lang=pt')
    assert.equal(await blockedBrowser.evaluate(`!!${entryDialog}`), true, 'blocked storage still shows entry screen')
    await startLaunchObserver(blockedBrowser, { expectedMode: 'recruiter', expectReduced: false })
    await blockedBrowser.click('[data-entry-action="recruiter"]')
    const blockedLaunch = await awaitLaunchObserver(blockedBrowser)
    assert.equal(blockedLaunch.sawLaunching, true)
    assert.equal(blockedLaunch.signal, 'green')
    assert.equal(blockedLaunch.carSeen, true)
    assert.equal(blockedLaunch.closedCleanly, true)
    assert.equal(blockedLaunch.destinationMode, 'recruiter')
    assert.deepEqual(blockedBrowser.errors, [], 'blocked storage produces zero console errors')
  } finally {
    await blockedBrowser.close()
  }
})
