// UI cyan accent migration + WCAG contrast + M30c accessibility (skip link, heading hierarchy, >=44px targets,
// localized Horta chip, 667x375 author credit safe margin).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { portfolioContent, technologyLabel } from '../src/content/portfolio.ts'
import { uiLabels } from '../src/features/uiLabels.ts'
import { openBrowser } from './cdpBrowser.mjs'

const base = process.env.DRF_UI_CIANO_URL ?? 'http://127.0.0.1:5175/'

function relativeLuminance(hex) {
  const clean = hex.replace(/^#/, '').slice(0, 6)
  const [r, g, b] = [0, 2, 4]
    .map(i => parseInt(clean.slice(i, i + 2), 16) / 255)
    .map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrastRatio(a, b) {
  const l1 = relativeLuminance(a)
  const l2 = relativeLuminance(b)
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

function parseTokens(css) {
  const tokens = {}
  for (const match of css.matchAll(/(--drf-[a-z-]+)\s*:\s*(#[0-9a-fA-F]{6})\s*;/g)) {
    tokens[match[1]] = match[2].toLowerCase()
  }
  return tokens
}

test('Cyan accent tokens pass WCAG contrast (>= 4.5:1 text/icons, >= 3:1 borders/indicators) on all used backgrounds', () => {
  const tokensCss = readFileSync(new URL('../src/styles/tokens.css', import.meta.url), 'utf8')
  const tokens = parseTokens(tokensCss)

  // Entry screen keeps --drf-red untouched in tokens.css.
  assert.equal(tokens['--drf-red'], '#8e1726', '--drf-red preserved for entry screen')
  assert.equal(tokens['--drf-accent'], '#17a7b8', '--drf-accent matches DRF-01 cyan')
  assert.ok(tokens['--drf-accent-surface'], '--drf-accent-surface defined')
  assert.ok(tokens['--drf-accent-bright'], '--drf-accent-bright defined')

  const darkSurfaces = {
    black: tokens['--drf-black'],
    hudSurface: '#0e1115',
    workstation: '#12151a',
    carbon: tokens['--drf-carbon'],
    dialog: '#0b121c',
    dialogControl: '#101a26',
    sceneHotspot: '#0c1421',
  }

  // Text / icon contrast >= 4.5:1
  const textPairs = [
    ['--drf-white on --drf-accent-surface', tokens['--drf-white'], tokens['--drf-accent-surface']],
    ['#ffffff on --drf-accent-surface (guide primary)', '#ffffff', tokens['--drf-accent-surface']],
    ['#eff4f5 on --drf-accent-surface (3D pin active)', '#eff4f5', tokens['--drf-accent-surface']],
    ['--drf-black on --drf-accent', tokens['--drf-black'], tokens['--drf-accent']],
    ['--drf-accent-bright on dialog (#0b121c)', tokens['--drf-accent-bright'], darkSurfaces.dialog],
    ['--drf-accent-bright on dialogControl (#101a26)', tokens['--drf-accent-bright'], darkSurfaces.dialogControl],
    ['--drf-accent-bright on hudSurface (#0e1115)', tokens['--drf-accent-bright'], darkSurfaces.hudSurface],
    ['--drf-accent-bright on carbon (#17191d)', tokens['--drf-accent-bright'], darkSurfaces.carbon],
    ...Object.entries(darkSurfaces).map(([name, bg]) => [`--drf-accent on ${name}`, tokens['--drf-accent'], bg]),
  ]
  for (const [label, fg, bg] of textPairs) {
    const ratio = contrastRatio(fg, bg)
    assert.ok(ratio >= 4.5, `${label} (${fg} on ${bg}) contrast ${ratio.toFixed(2)}:1 must be >= 4.5:1`)
  }

  // Border / non-text indicator contrast >= 3.0:1
  const borderPairs = [
    ...Object.entries(darkSurfaces).map(([name, bg]) => [`--drf-accent border on ${name}`, tokens['--drf-accent'], bg]),
    ...Object.entries(darkSurfaces).map(([name, bg]) => [`--drf-accent-surface indicator on ${name}`, tokens['--drf-accent-surface'], bg]),
    ['--drf-accent-bright border on dialog (#0b121c)', tokens['--drf-accent-bright'], darkSurfaces.dialog],
    ['--drf-accent-bright border on dialogControl (#101a26)', tokens['--drf-accent-bright'], darkSurfaces.dialogControl],
    ['--drf-accent-bright border on sceneHotspot (#0c1421)', tokens['--drf-accent-bright'], darkSurfaces.sceneHotspot],
  ]
  for (const [label, fg, bg] of borderPairs) {
    const ratio = contrastRatio(fg, bg)
    assert.ok(ratio >= 3.0, `${label} (${fg} on ${bg}) contrast ${ratio.toFixed(2)}:1 must be >= 3.0:1`)
  }

  // No UI CSS outside tokens.css and entryScreen.css references --drf-red or old hardcoded accent reds.
  const migratedCssFiles = [
    '../src/styles/ui/immersive.css',
    '../src/styles/ui/portfolio.css',
    '../src/features/carInspect.css',
    '../src/features/compactHud.css',
    '../src/features/nightShift.css',
    '../src/features/firstVisitGuide.css',
    '../src/features/showcase.css',
  ]
  for (const rel of migratedCssFiles) {
    const css = readFileSync(new URL(rel, import.meta.url), 'utf8')
    assert.doesNotMatch(css, /--drf-red|#b82c45|#ea879a|#e2445f|#621728/i, `${rel} uses cyan accent tokens instead of old reds`)
  }
})

test('M30c copy & catalogue: skip link labels and localized Horta Inteligente sensor chip', () => {
  assert.equal(uiLabels('pt').skip, 'Pular para o conteúdo')
  assert.equal(uiLabels('en').skip, 'Skip to content')

  const horta = portfolioContent.projects.find(p => p.id === 'horta-inteligente')
  assert.ok(horta)
  assert.deepEqual(horta.technologies, ['ESP32', 'MQTT', 'Sensores'])
  assert.equal(technologyLabel('Sensores', 'pt'), 'Sensores')
  assert.equal(technologyLabel('Sensores', 'en'), 'Sensors')
  assert.equal(technologyLabel('MQTT', 'en'), 'MQTT')
})

test('Browser a11y & UI cyan: skip link focus, >=44px targets, heading hierarchy (1440/390/844), Horta chip, 667x375 credit margin', { timeout: 240000 }, async () => {
  const browser = await openBrowser(base)
  try {
    const smallTargetsExpr = `(() => {
      const sels = 'a[href], button, input, select, textarea, summary, [tabindex]:not([tabindex="-1"])'
      const out = []
      for (const el of document.querySelectorAll(sels)) {
        if (el.closest('[hidden]') || el.closest('.drf-skip') || el.classList.contains('drf-skip')) continue
        const s = getComputedStyle(el)
        if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) continue
        if (el.closest('details:not([open])') && el.tagName !== 'SUMMARY') continue
        const r = el.getBoundingClientRect()
        if (r.width <= 1 && r.height <= 1) continue
        if (el.tagName === 'INPUT' && el.type === 'radio' && el.closest('label')) {
          const lr = el.closest('label').getBoundingClientRect()
          if (lr.width >= 43.5 && lr.height >= 43.5) continue
        }
        if (r.width < 43.5 || r.height < 43.5) {
          out.push({
            tag: el.tagName.toLowerCase(),
            id: el.id || null,
            cls: el.className?.toString?.().slice(0, 50) || '',
            text: (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 40),
            w: Math.round(r.width * 10) / 10,
            h: Math.round(r.height * 10) / 10,
          })
        }
      }
      return out
    })()`

    const headingSkipsExpr = `(() => {
      const hs = [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].filter(el => {
        if (el.closest('[hidden]')) return false
        const s = getComputedStyle(el)
        if (s.display === 'none' || s.visibility === 'hidden') return false
        if (el.closest('details:not([open])')) return false
        return true
      })
      const levels = hs.map(el => ({ tag: el.tagName.toLowerCase(), level: Number(el.tagName[1]), text: (el.textContent || '').trim().slice(0, 40) }))
      const skips = []
      for (let i = 1; i < levels.length; i++) {
        if (levels[i].level > levels[i - 1].level + 1) skips.push({ from: levels[i - 1], to: levels[i] })
      }
      return { count: levels.length, skips }
    })()`

    // 1. Skip link works as first Tab stop and moves focus to content in both Immersive and Recruiter (PT/EN).
    await browser.viewport(1440, 900, false)
    for (const locale of ['pt', 'en']) {
      const expectedText = locale === 'pt' ? 'Pular para o conteúdo' : 'Skip to content'

      // Immersive skip link
      await browser.load(`/?lang=${locale}&mode=immersive&a11y=skip-imm-${locale}#garage`, { reduced: true })
      await browser.evaluate(`document.body.focus?.(); (document.activeElement)?.blur?.(); true`)
      await browser.command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
      await browser.command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
      const immSkip = await browser.evaluate(`({ cls: document.activeElement?.className ?? '', text: document.activeElement?.textContent?.trim() ?? '' })`)
      assert.equal(immSkip.cls, 'drf-skip', `first Tab focuses skip link in immersive (${locale})`)
      assert.equal(immSkip.text, expectedText, `skip link text matches ${locale}`)

      await browser.command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' })
      await browser.command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
      await browser.waitFor(`!!document.querySelector('#drf-reading')`, 40)
      await browser.frames()
      const immTarget = await browser.evaluate(`document.activeElement?.id ?? ''`)
      assert.equal(immTarget, 'drf-reading-title', `skip link moves focus to reading heading in immersive (${locale})`)

      // Recruiter skip link
      await browser.load(`/?lang=${locale}&mode=recruiter&a11y=skip-rec-${locale}#garage`, { reduced: true })
      await browser.evaluate(`(document.activeElement)?.blur?.(); true`)
      await browser.command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
      await browser.command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
      const recSkip = await browser.evaluate(`({ cls: document.activeElement?.className ?? '', text: document.activeElement?.textContent?.trim() ?? '' })`)
      assert.equal(recSkip.cls, 'drf-skip', `first Tab focuses skip link in recruiter (${locale})`)
      assert.equal(recSkip.text, expectedText, `recruiter skip link text matches ${locale}`)

      await browser.command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' })
      await browser.command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
      await browser.frames()
      const recTarget = await browser.evaluate(`document.activeElement?.id ?? ''`)
      assert.equal(recTarget, 'drf-content', `skip link moves focus to main content in recruiter (${locale})`)
    }

    // 2. Targets >= 44px & heading hierarchy (no skipped levels) across 1440x900, 390x844, 844x390 + computed cyan accent.
    for (const [width, height, mobile] of [[1440, 900, false], [390, 844, true], [844, 390, true]]) {
      const tag = `${width}x${height}`
      await browser.viewport(width, height, mobile)
      await browser.command('Emulation.setTouchEmulationEnabled', mobile ? { enabled: true, maxTouchPoints: 5 } : { enabled: false })

      await browser.load(`/?lang=pt&mode=immersive&a11y=${tag}#garage`, { reduced: true })
      assert.deepEqual(await browser.evaluate(smallTargetsExpr), [], `garage has no targets < 44px at ${tag}`)
      assert.deepEqual((await browser.evaluate(headingSkipsExpr)).skips, [], `garage headings do not skip levels at ${tag}`)

      // Verify computed cyan accent colors on live HUD.
      const colors = await browser.evaluate(`({
        showcaseTop: getComputedStyle(document.querySelector('#drf-showcase')).borderTopColor,
        navActiveBg: getComputedStyle(document.querySelector('.drf-hud-nav button[aria-current]')).backgroundColor,
        inspectRight: getComputedStyle(document.querySelector('#drf-car-inspect-trigger')).borderRightColor,
      })`)
      assert.equal(colors.showcaseTop, 'rgb(23, 167, 184)', `showcase top border is cyan at ${tag}`)
      assert.equal(colors.navActiveBg, 'rgb(13, 114, 128)', `active nav background is cyan surface at ${tag}`)
      assert.equal(colors.inspectRight, 'rgb(23, 167, 184)', `inspect button accent border is cyan at ${tag}`)

      // Open gear (desktop) or menu (mobile) and verify volume slider + controls >= 44px.
      if (mobile) {
        await browser.click('.drf-hud-menu > summary')
        await browser.waitFor(`document.querySelector('.drf-hud-menu')?.open === true`, 40)
        assert.deepEqual(await browser.evaluate(smallTargetsExpr), [], `mobile menu open has no targets < 44px at ${tag}`)
        await browser.key('Escape')
        await browser.waitFor(`document.querySelector('.drf-hud-menu')?.open === false`, 40)
      } else {
        await browser.click('.drf-gear-control > summary')
        await browser.waitFor(`document.querySelector('.drf-gear-control')?.open === true`, 40)
        assert.deepEqual(await browser.evaluate(smallTargetsExpr), [], `gear open has no targets < 44px at ${tag}`)
        await browser.key('Escape')
        await browser.waitFor(`document.querySelector('.drf-gear-control')?.open === false`, 40)
      }

      // Open case workbench (all 3 tabs) and verify no heading skip and no target < 44px.
      await browser.click('#drf-inspect')
      await browser.waitFor(`!!document.querySelector('#drf-reading')`, 40)
      for (const tab of ['overview', 'engineering', 'evidence']) {
        await browser.click(`[data-case-tab="${tab}"]`)
        await browser.waitFor(`document.querySelector('.drf-case-pane')?.dataset.caseSection === ${JSON.stringify(tab)}`, 40)
        assert.deepEqual(await browser.evaluate(smallTargetsExpr), [], `case tab ${tab} has no targets < 44px at ${tag}`)
        assert.deepEqual((await browser.evaluate(headingSkipsExpr)).skips, [], `case tab ${tab} headings do not skip levels at ${tag}`)
      }
      await browser.click('.drf-workstation-close')
      await browser.waitFor(`!document.querySelector('#drf-reading')`, 40)

      // Open Telemetry reading and verify toolbar + Skiper UI link >= 44px and no heading skip.
      await browser.click('.drf-hud-nav button:nth-child(2)')
      await browser.waitFor(`document.querySelector('.drf-hud-nav button:nth-child(2)')?.getAttribute('aria-current') === 'location'`, 40)
      await browser.click('#drf-inspect')
      await browser.waitFor(`!!document.querySelector('#drf-reading[data-station="telemetry"]')`, 40)
      assert.deepEqual(await browser.evaluate(smallTargetsExpr), [], `telemetry reading has no targets < 44px at ${tag}`)
      assert.deepEqual((await browser.evaluate(headingSkipsExpr)).skips, [], `telemetry headings do not skip levels at ${tag}`)

      // Recruiter Mode (with details expanded): cyan header border, >= 44px targets, no heading skip.
      await browser.load(`/?lang=pt&mode=recruiter&a11y=rec-${tag}#garage`, { reduced: true })
      await browser.evaluate(`document.querySelectorAll('.drf-recruiter-details').forEach(d => d.open = true); true`)
      assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('.drf-header')).borderTopColor`), 'rgb(23, 167, 184)', `Recruiter header top border is cyan at ${tag}`)
      assert.deepEqual(await browser.evaluate(smallTargetsExpr), [], `Recruiter Mode has no targets < 44px at ${tag}`)
      assert.deepEqual((await browser.evaluate(headingSkipsExpr)).skips, [], `Recruiter Mode headings do not skip levels at ${tag}`)
    }

    // 3. Horta Inteligente chip shows only active locale (PT: Sensores, EN: Sensors) on Garage card, Case and Recruiter card.
    await browser.viewport(1440, 900, false)
    await browser.command('Emulation.setTouchEmulationEnabled', { enabled: false })
    for (const locale of ['pt', 'en']) {
      const expected = locale === 'pt' ? 'Sensores' : 'Sensors'
      const forbidden = locale === 'pt' ? 'Sensors' : 'Sensores'

      await browser.load(`/?lang=${locale}&mode=immersive&a11y=horta-${locale}#garage/horta-inteligente`, { reduced: true })
      const garageChips = await browser.evaluate(`[...document.querySelectorAll('.drf-program-stack li')].map(el => el.textContent.trim())`)
      assert.deepEqual(garageChips, ['ESP32', 'MQTT', expected], `Garage Horta card chips localized in ${locale}`)
      assert.equal(garageChips.some(c => c.includes(forbidden) || c.includes('/')), false)

      await browser.click('#drf-inspect')
      await browser.waitFor(`!!document.querySelector('#drf-reading')`, 40)
      const caseChips = await browser.evaluate(`[...document.querySelectorAll('.drf-case-stack .drf-chips li')].map(el => el.textContent.trim())`)
      assert.deepEqual(caseChips, ['ESP32', 'MQTT', expected], `Case Horta chips localized in ${locale}`)

      await browser.load(`/?lang=${locale}&mode=recruiter&a11y=horta-rec-${locale}#garage`, { reduced: true })
      await browser.click('#drf-show-all-projects')
      await browser.waitFor(`!!document.querySelector('[data-project-id="horta-inteligente"]')`, 40)
      const recChips = await browser.evaluate(`[...document.querySelectorAll('[data-project-id="horta-inteligente"] > .drf-chips li')].map(el => el.textContent.trim())`)
      assert.deepEqual(recChips, ['ESP32', 'MQTT', expected], `Recruiter Horta card chips localized in ${locale}`)
    }

    // 4. 667x375 author credit ("Davi Ramos Ferreira") has safe left margin aligned with header/nav, never clipped.
    await browser.viewport(667, 375, true)
    await browser.command('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
    await browser.load('/?lang=pt&mode=immersive&a11y=667#garage', { reduced: true })
    const credit667 = await browser.evaluate(`(() => {
      const credit = document.querySelector('.drf-hud-credit').getBoundingClientRect()
      const header = document.querySelector('.drf-hud-header').getBoundingClientRect()
      const nav = document.querySelector('.drf-hud-nav').getBoundingClientRect()
      return {
        creditLeft: credit.left,
        creditRight: credit.right,
        headerLeft: header.left,
        navLeft: nav.left,
        text: document.querySelector('.drf-hud-credit').textContent.trim(),
      }
    })()`)
    assert.ok(credit667.text.includes('Davi Ramos Ferreira'))
    assert.ok(credit667.creditLeft >= 12, `667x375 credit left margin >= 12px (got ${credit667.creditLeft})`)
    assert.ok(Math.abs(credit667.creditLeft - credit667.headerLeft) <= 1, `667x375 credit aligned with header (${credit667.creditLeft} vs ${credit667.headerLeft})`)
    assert.ok(Math.abs(credit667.creditLeft - credit667.navLeft) <= 1, `667x375 credit aligned with nav (${credit667.creditLeft} vs ${credit667.navLeft})`)

    assert.deepEqual(browser.errors, [], 'no console or network errors')
  } finally {
    await browser.close()
  }
})
