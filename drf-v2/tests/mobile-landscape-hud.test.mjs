// Mobile landscape (low height) HUD regression: installed Chrome + native CDP.
// Covers 915×412, 844×390 and 667×375 (mobile, touch) in PT and EN:
// no overlaps, no clipping outside viewport, >= 44px touch targets, menu/sheet/case open & close.
import test from 'node:test'
import assert from 'node:assert/strict'
import { openBrowser } from './cdpBrowser.mjs'

const base = process.env.DRF_LANDSCAPE_URL ?? 'http://127.0.0.1:5175/'

const landscapeCases = [
  [915, 412],
  [844, 390],
  [667, 375],
]

test('Mobile landscape HUD: no overlap, no clipping, >=44px targets, open and close case (915×412, 844×390, 667×375, PT/EN)', { timeout: 240000 }, async () => {
  const browser = await openBrowser(base)
  try {
    for (const [width, height] of landscapeCases) {
      await browser.viewport(width, height, true)
      await browser.command('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })

      for (const locale of ['pt', 'en']) {
        const tag = `${width}x${height}/${locale}`
        await browser.load(`/?lang=${locale}&mode=immersive&landscape=${width}-${locale}#garage`, { reduced: true })

        // 1. Default garage state: compact HUD active, no overlaps between header, showcase, zone nav, status/credit and badge,
        // nothing clipped outside viewport, all visible interactive controls >= 44×44 px.
        const initial = await browser.evaluate(`(() => {
          const eps = 0.5
          const isVisibleBox = el => {
            if (!el) return null
            const s = getComputedStyle(el)
            if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) return null
            const r = el.getBoundingClientRect()
            if (r.width <= 1 && r.height <= 1) return null
            return { top: r.top, left: r.left, right: r.right, bottom: r.bottom, width: r.width, height: r.height }
          }
          const overlaps = (a, b) => a && b && a.left < b.right - eps && a.right > b.left + eps && a.top < b.bottom - eps && a.bottom > b.top + eps
          const inViewport = r => !r || (r.left >= -eps && r.top >= -eps && r.right <= innerWidth + eps && r.bottom <= innerHeight + eps)

          const regions = {
            header: isVisibleBox(document.querySelector('.drf-hud-header')),
            nav: isVisibleBox(document.querySelector('.drf-hud-nav')),
            showcase: isVisibleBox(document.querySelector('#drf-showcase')),
            status: isVisibleBox(document.querySelector('.drf-scene-status')),
            credit: isVisibleBox(document.querySelector('.drf-hud-credit')),
            badge: isVisibleBox(document.querySelector('.drf-zone-coordinate')),
          }

          const regionPairs = []
          const names = Object.keys(regions)
          for (let i = 0; i < names.length; i++) {
            for (let j = i + 1; j < names.length; j++) {
              if (overlaps(regions[names[i]], regions[names[j]])) regionPairs.push(names[i] + ' vs ' + names[j])
            }
          }

          const clippedRegions = names.filter(name => !inViewport(regions[name]))

          // Header items in one row without overlapping each other.
          const headerItems = [
            ['brand', document.querySelector('.drf-hud-brand')],
            ['menu', document.querySelector('.drf-hud-menu > summary')],
            ['cv', document.querySelector('.drf-hud-tools a.drf-cv-switch')],
            ['recruiter', document.querySelector('.drf-hud-tools button.drf-recruiter-switch')],
          ].map(([name, el]) => [name, isVisibleBox(el)])
          const headerOverlaps = []
          for (let i = 0; i < headerItems.length; i++) {
            for (let j = i + 1; j < headerItems.length; j++) {
              if (overlaps(headerItems[i][1], headerItems[j][1])) headerOverlaps.push(headerItems[i][0] + ' vs ' + headerItems[j][0])
            }
          }

          const targets = [
            ...document.querySelectorAll('.drf-hud-menu > summary, .drf-hud-tools a.drf-cv-switch, .drf-hud-tools button.drf-recruiter-switch, .drf-hud-nav button, .drf-showcase-toggle, #drf-inspect'),
          ]
          const smallTargets = targets
            .map(el => {
              const r = isVisibleBox(el)
              if (!r) return { label: el.className || el.id, hidden: true }
              if (r.width < 43.5 || r.height < 43.5) return { label: el.getAttribute('aria-label') || el.textContent?.trim(), w: Math.round(r.width), h: Math.round(r.height) }
              if (!inViewport(r)) return { label: el.getAttribute('aria-label') || el.textContent?.trim(), clipped: true }
              return null
            })
            .filter(Boolean)

          return {
            compact: document.querySelector('#drf-showcase')?.dataset.compact ?? null,
            sheet: document.querySelector('#drf-showcase')?.dataset.sheet ?? null,
            overflowX: document.documentElement.scrollWidth > innerWidth,
            overflowY: document.documentElement.scrollHeight > innerHeight,
            regions,
            regionPairs,
            clippedRegions,
            headerOverlaps,
            smallTargets,
          }
        })()`)

        assert.equal(initial.compact, 'true', `compact HUD active at ${tag}`)
        assert.equal(initial.sheet, 'closed', `program sheet starts collapsed at ${tag}`)
        assert.equal(initial.overflowX, false, `no horizontal overflow at ${tag}`)
        assert.equal(initial.overflowY, false, `no vertical overflow at ${tag}`)
        assert.ok(initial.regions.header && initial.regions.nav && initial.regions.showcase && initial.regions.credit, `key HUD regions visible at ${tag}`)
        assert.deepEqual(initial.regionPairs, [], `no region overlaps at ${tag}`)
        assert.deepEqual(initial.clippedRegions, [], `no clipped regions at ${tag}`)
        assert.deepEqual(initial.headerOverlaps, [], `no header control overlaps at ${tag}`)
        assert.deepEqual(initial.smallTargets, [], `all initial touch targets >= 44px and inside viewport at ${tag}`)

        // 2. Open Menu popover: stays inside viewport, does not overlap showcase or zone nav, closes on Escape.
        await browser.click('.drf-hud-menu > summary')
        await browser.waitFor(`document.querySelector('.drf-hud-menu')?.open === true`, 40)
        const menuState = await browser.evaluate(`(() => {
          const eps = 0.5
          const p = document.querySelector('.drf-hud-menu-panel')?.getBoundingClientRect()
          const s = document.querySelector('#drf-showcase')?.getBoundingClientRect()
          const n = document.querySelector('.drf-hud-nav')?.getBoundingClientRect()
          const overlaps = (a, b) => a && b && a.left < b.right - eps && a.right > b.left + eps && a.top < b.bottom - eps && a.bottom > b.top + eps
          return {
            inViewport: !!p && p.left >= -eps && p.top >= -eps && p.right <= innerWidth + eps && p.bottom <= innerHeight + eps,
            overlapsShowcase: overlaps(p, s),
            overlapsNav: overlaps(p, n),
          }
        })()`)
        assert.equal(menuState.inViewport, true, `menu panel fits inside viewport at ${tag}`)
        assert.equal(menuState.overlapsShowcase, false, `menu panel clears collapsed showcase at ${tag}`)
        assert.equal(menuState.overlapsNav, false, `menu panel clears zone nav at ${tag}`)
        await browser.key('Escape')
        await browser.waitFor(`document.querySelector('.drf-hud-menu')?.open === false`, 40)

        // 3. Expand program sheet: clears header & zone nav, fits viewport, all sheet buttons >= 44px.
        await browser.click('.drf-showcase-toggle')
        await browser.waitFor(`document.querySelector('#drf-showcase')?.dataset.sheet === 'open'`, 40)
        await browser.frames()
        const sheetState = await browser.evaluate(`(() => {
          const eps = 0.5
          const h = document.querySelector('.drf-hud-header')?.getBoundingClientRect()
          const s = document.querySelector('#drf-showcase')?.getBoundingClientRect()
          const n = document.querySelector('.drf-hud-nav')?.getBoundingClientRect()
          const c = document.querySelector('.drf-hud-credit')?.getBoundingClientRect()
          const overlaps = (a, b) => a && b && a.left < b.right - eps && a.right > b.left + eps && a.top < b.bottom - eps && a.bottom > b.top + eps
          const controls = [...document.querySelectorAll('#drf-showcase button, #drf-showcase select, #drf-showcase a')]
          const small = controls.map(el => {
            const r = el.getBoundingClientRect()
            return (r.width < 43.5 || r.height < 43.5) ? { label: el.getAttribute('aria-label') || el.textContent?.trim(), w: Math.round(r.width), h: Math.round(r.height) } : null
          }).filter(Boolean)
          return {
            inViewport: !!s && s.left >= -eps && s.top >= -eps && s.right <= innerWidth + eps && s.bottom <= innerHeight + eps,
            overlapsHeader: overlaps(s, h),
            overlapsNav: overlaps(s, n),
            overlapsCredit: overlaps(s, c),
            small,
          }
        })()`)
        assert.equal(sheetState.inViewport, true, `expanded sheet fits viewport at ${tag}`)
        assert.equal(sheetState.overlapsHeader, false, `expanded sheet clears header at ${tag}`)
        assert.equal(sheetState.overlapsNav, false, `expanded sheet clears zone nav at ${tag}`)
        assert.equal(sheetState.overlapsCredit, false, `expanded sheet clears author credit at ${tag}`)
        assert.deepEqual(sheetState.small, [], `all expanded sheet controls >= 44px at ${tag}`)

        // 4. Open case from #drf-open-case, verify workstation geometry & targets, then close and return to garage.
        await browser.click('#drf-open-case')
        await browser.waitFor(`!!document.querySelector('#drf-reading')`, 60)
        await browser.frames()
        const caseState = await browser.evaluate(`(() => {
          const eps = 0.5
          const h = document.querySelector('.drf-hud-header')?.getBoundingClientRect()
          const w = document.querySelector('#drf-reading')?.getBoundingClientRect()
          const n = document.querySelector('.drf-hud-nav')?.getBoundingClientRect()
          const closeBtn = document.querySelector('.drf-workstation-close')?.getBoundingClientRect()
          const title = document.querySelector('#drf-reading-title')?.textContent?.trim()
          const body = document.querySelector('.drf-workstation-body')?.getBoundingClientRect()
          const overlaps = (a, b) => a && b && a.left < b.right - eps && a.right > b.left + eps && a.top < b.bottom - eps && a.bottom > b.top + eps
          return {
            title,
            inViewport: !!w && w.left >= -eps && w.top >= -eps && w.right <= innerWidth + eps && w.bottom <= innerHeight + eps,
            overlapsHeader: overlaps(w, h),
            overlapsNav: overlaps(w, n),
            closeTargetOk: !!closeBtn && closeBtn.width >= 43.5 && closeBtn.height >= 43.5,
            bodyHeight: body ? Math.round(body.height) : 0,
          }
        })()`)
        assert.ok(caseState.title && caseState.title.length > 0, `case title rendered at ${tag}`)
        assert.equal(caseState.inViewport, true, `workstation fits inside viewport at ${tag}`)
        assert.equal(caseState.overlapsHeader, false, `workstation clears header at ${tag}`)
        assert.equal(caseState.overlapsNav, false, `workstation clears zone nav at ${tag}`)
        assert.equal(caseState.closeTargetOk, true, `workstation close button >= 44px at ${tag}`)
        assert.ok(caseState.bodyHeight >= 100, `workstation body has readable height (${caseState.bodyHeight}px) at ${tag}`)

        // Close case and verify return to garage HUD.
        await browser.click('.drf-workstation-close')
        await browser.waitFor(`!document.querySelector('#drf-reading')`, 40)
        await browser.frames()

        // Collapse sheet back, open case directly via #drf-inspect and verify workstation also clears collapsed showcase.
        await browser.click('.drf-showcase-toggle')
        await browser.waitFor(`document.querySelector('#drf-showcase')?.dataset.sheet === 'closed'`, 40)
        await browser.click('#drf-inspect')
        await browser.waitFor(`!!document.querySelector('#drf-reading')`, 60)
        await browser.frames()
        const inspectCase = await browser.evaluate(`(() => {
          const eps = 0.5
          const w = document.querySelector('#drf-reading')?.getBoundingClientRect()
          const s = document.querySelector('#drf-showcase')?.getBoundingClientRect()
          const overlaps = (a, b) => a && b && a.left < b.right - eps && a.right > b.left + eps && a.top < b.bottom - eps && a.bottom > b.top + eps
          return { overlapsShowcase: overlaps(w, s) }
        })()`)
        assert.equal(inspectCase.overlapsShowcase, false, `workstation clears collapsed showcase at ${tag}`)
        await browser.click('.drf-workstation-close')
        await browser.waitFor(`!document.querySelector('#drf-reading')`, 40)
        await browser.frames()

        // Verify second station (telemetry) has no overlap either.
        await browser.click('.drf-hud-nav button:nth-child(2)')
        await browser.waitFor(`document.querySelector('.drf-hud-nav button:nth-child(2)')?.getAttribute('aria-current') === 'location'`, 40)
        await browser.frames()
        const telemetryState = await browser.evaluate(`(() => {
          const eps = 0.5
          const h = document.querySelector('.drf-hud-header')?.getBoundingClientRect()
          const s = document.querySelector('#drf-showcase')?.getBoundingClientRect()
          const n = document.querySelector('.drf-hud-nav')?.getBoundingClientRect()
          const overlaps = (a, b) => a && b && a.left < b.right - eps && a.right > b.left + eps && a.top < b.bottom - eps && a.bottom > b.top + eps
          return {
            inViewport: !!s && s.left >= -eps && s.top >= -eps && s.right <= innerWidth + eps && s.bottom <= innerHeight + eps,
            overlapsHeader: overlaps(s, h),
            overlapsNav: overlaps(s, n),
          }
        })()`)
        assert.equal(telemetryState.inViewport, true, `telemetry showcase fits viewport at ${tag}`)
        assert.equal(telemetryState.overlapsHeader, false, `telemetry showcase clears header at ${tag}`)
        assert.equal(telemetryState.overlapsNav, false, `telemetry showcase clears zone nav at ${tag}`)
      }
    }

    assert.deepEqual(browser.errors, [], 'no console or network errors')
  } finally {
    await browser.close()
  }
})
