// M30b: header cleanup ("DRF"), grouped controls (single gear, globe PT/EN, Collection + ?),
// equal CV/Recruiter height across 1440/390/320, mobile menu UX fixes, Recruiter top landing, and marker focus.
import test from 'node:test'
import assert from 'node:assert/strict'
import { openBrowser } from './cdpBrowser.mjs'

const base = process.env.DRF_M30B_URL ?? 'http://127.0.0.1:5175/'

test('M30b: brand, gear panel, language, grouped Collection/?, equal CV/Recruiter, mobile menu and Recruiter top landing', { timeout: 240000 }, async () => {
  const browser = await openBrowser(base)
  try {
    for (const [width, height] of [[1440, 900], [390, 844], [320, 640]]) {
      const mobile = width < 1000
      await browser.viewport(width, height, mobile)
      for (const locale of ['pt', 'en']) {
        await browser.load(`/?lang=${locale}&mode=immersive&m30b=${width}-${locale}#garage`, { reduced: true })

        // 1. Brand shows only "DRF"; fictional team disclaimer stays in footer (accessible to SR); name visible on mobile.
        const brand = await browser.evaluate(`(() => {
          const b = document.querySelector('.drf-hud-brand')
          const fiction = document.querySelector('.drf-hud-fiction')
          const credit = document.querySelector('.drf-hud-credit')
          const cRect = credit?.getBoundingClientRect()
          const fStyle = fiction ? getComputedStyle(fiction) : null
          return {
            brandText: b?.textContent?.trim(),
            fictionText: fiction?.textContent?.trim(),
            fictionAccessible: !!fiction && fiction.getAttribute('aria-hidden') !== 'true' && fStyle?.display !== 'none' && fStyle?.visibility !== 'hidden',
            creditText: credit?.textContent?.trim(),
            creditVisible: !!credit && credit.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && cRect.top >= 0 && cRect.bottom <= innerHeight,
            overflow: document.documentElement.scrollWidth > innerWidth,
          }
        })()`)
        assert.equal(brand.brandText, 'DRF', `brand shows only DRF at ${width}/${locale}`)
        assert.equal(brand.fictionAccessible, true, `fictional team notice accessible in footer at ${width}/${locale}`)
        assert.ok(brand.fictionText && brand.fictionText.length > 0, `fictional team notice non-empty at ${width}/${locale}`)
        assert.ok(brand.creditText?.includes('Davi Ramos Ferreira'), `author name present at ${width}/${locale}`)
        assert.equal(brand.creditVisible, true, `author name visible on first screen at ${width}/${locale}`)
        assert.equal(brand.overflow, false, `no horizontal overflow at ${width}/${locale}`)

        // 2. Desktop gear panel vs mobile menu + equal CV & Recruiter height (±1 px) + language globe + Collection/? group.
        if (!mobile) {
          const desktop = await browser.evaluate(`(() => {
            const cv = document.querySelector('.drf-hud-tools a.drf-cv-switch')
            const rec = document.querySelector('.drf-hud-tools button.drf-recruiter-switch')
            const loc = document.querySelector('.drf-hud-tools .drf-hud-locale')
            const col = document.querySelector('.drf-hud-group .drf-collection-switch')
            const guide = document.querySelector('.drf-hud-group .drf-guide-switch')
            const gear = document.querySelector('.drf-gear-control')
            const cvR = cv.getBoundingClientRect()
            const recR = rec.getBoundingClientRect()
            const colR = col.getBoundingClientRect()
            const guideR = guide.getBoundingClientRect()
            return {
              cvH: cvR.height,
              recH: recR.height,
              colTop: colR.top,
              guideTop: guideR.top,
              colRight: colR.right,
              guideLeft: guideR.left,
              hasGlobe: !!loc.querySelector('svg'),
              hasFlags: /[\\u{1F1E6}-\\u{1F1FF}]/u.test(loc.textContent ?? ''),
              ptLang: loc.querySelectorAll('button')[0]?.getAttribute('lang'),
              enLang: loc.querySelectorAll('button')[1]?.getAttribute('lang'),
              gearExists: !!gear,
            }
          })()`)
          assert.ok(Math.abs(desktop.cvH - desktop.recH) <= 1, `CV (${desktop.cvH}) and Recruiter (${desktop.recH}) same height ±1px at ${width}/${locale}`)
          assert.ok(Math.abs(desktop.colTop - desktop.guideTop) <= 2, `Collection and ? side-by-side at ${width}/${locale}`)
          assert.ok(Math.abs(desktop.guideLeft - desktop.colRight) <= 4, `Collection and ? grouped together at ${width}/${locale}`)
          assert.equal(desktop.hasGlobe, true, `globe icon present in locale switch at ${width}/${locale}`)
          assert.equal(desktop.hasFlags, false, `no flag emojis in locale switch at ${width}/${locale}`)
          assert.equal(desktop.ptLang, 'pt')
          assert.equal(desktop.enLang, 'en')
          assert.equal(desktop.gearExists, true, `single gear button exists at ${width}/${locale}`)

          // Open gear panel and verify all 4 controls + audio off by default.
          await browser.click('.drf-gear-control > summary')
          await browser.waitFor(`document.querySelector('.drf-gear-control')?.open === true`, 40)
          const gearState = await browser.evaluate(`(() => {
            const panel = document.querySelector('.drf-gear-panel')
            const audio = panel.querySelector('#drf-audio-toggle')
            const volume = panel.querySelector('#drf-audio-volume')
            const ambient = panel.querySelector('#drf-ambient-toggle')
            const motion = panel.querySelectorAll('input[name="drf-motion"]')
            const quality = panel.querySelectorAll('input[name="drf-quality"]')
            return {
              audioVisible: audio?.checkVisibility() ?? false,
              audioPressed: audio?.getAttribute('aria-pressed'),
              volumeVisible: volume?.checkVisibility() ?? false,
              ambientVisible: ambient?.checkVisibility() ?? false,
              motionCount: motion.length,
              qualityCount: quality.length,
            }
          })()`)
          assert.equal(gearState.audioVisible, true, `audio control inside gear at ${width}/${locale}`)
          assert.equal(gearState.audioPressed, 'false', `audio stays OFF by default at ${width}/${locale}`)
          assert.equal(gearState.volumeVisible, true, `volume slider inside gear at ${width}/${locale}`)
          assert.equal(gearState.ambientVisible, true, `ambient control inside gear at ${width}/${locale}`)
          assert.equal(gearState.motionCount, 3, `motion options inside gear at ${width}/${locale}`)
          assert.equal(gearState.qualityCount, 4, `graphics quality options inside gear at ${width}/${locale}`)
          await browser.key('Escape')
          await browser.waitFor(`document.querySelector('.drf-gear-control')?.open === false`, 40)

          // Marker focus outline geometry check on 01, 03, 04 (UX-08).
          for (const idx of [1, 3, 4]) {
            const navInfo = await browser.evaluate(`(() => {
              const nav = document.querySelector('.drf-hud-nav')
              const btn = nav.querySelector('button:nth-child(${idx})')
              const next = nav.querySelector('button:nth-child(${idx + 1})')
              btn.focus()
              const gap = next.getBoundingClientRect().top - btn.getBoundingClientRect().bottom
              return { gap, focused: document.activeElement === btn }
            })()`)
            assert.equal(navInfo.focused, true)
            assert.ok(navInfo.gap >= 5.5, `marker 0${idx} has enough gap (${navInfo.gap}px) so outline is never clipped by neighbor`)
          }
        } else {
          // Mobile: Menu label same in 390 and 320, compact CV & Recruiter both visible in top bar with same height (±1px),
          // correct PT/EN CV href + download + aria-label, menu does not overlap showcase,
          // gear section has 4 controls with audio OFF, and menu closes when opening Collection and How to navigate.
          const expectedCvHref = locale === 'pt' ? '/cv/Davi-Ramos-Ferreira-public-2026.pdf' : '/cv/Davi-Ramos-Ferreira-public-2026-en.pdf'
          const expectedCvAria = locale === 'pt' ? 'Baixar currículo (PDF)' : 'Download résumé (PDF)'
          const topMobile = await browser.evaluate(`(() => {
            const summary = document.querySelector('.drf-hud-menu > summary')
            const cv = document.querySelector('.drf-hud-tools a.drf-cv-switch')
            const rec = document.querySelector('.drf-hud-tools button.drf-recruiter-switch')
            const recSpan = rec?.querySelector('span')
            const sumR = summary.getBoundingClientRect()
            const cvR = cv.getBoundingClientRect()
            const recR = rec.getBoundingClientRect()
            const brandR = document.querySelector('.drf-hud-brand').getBoundingClientRect()
            return {
              menuLabel: summary?.textContent?.trim(),
              cvVisible: !!cv && cv.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
              cvText: cv?.textContent?.trim(),
              cvHref: cv?.getAttribute('href'),
              cvDownload: cv?.hasAttribute('download'),
              cvAria: cv?.getAttribute('aria-label'),
              cvH: cvR.height,
              cvW: cvR.width,
              cvLeft: cvR.left,
              cvRight: cvR.right,
              recText: rec?.textContent?.trim(),
              recSpanVisible: recSpan ? getComputedStyle(recSpan).display !== 'none' : false,
              recH: recR.height,
              recLeft: recR.left,
              recRight: recR.right,
              fitsRow: brandR.right <= sumR.left + 0.5 && sumR.right <= cvR.left + 0.5 && cvR.right <= recR.left + 0.5 && recR.right <= innerWidth + 0.5,
              noMenuCv: !document.querySelector('.drf-hud-menu-panel a.drf-cv-switch'),
            }
          })()`)
          assert.equal(topMobile.menuLabel, 'Menu', `consistent Menu label at ${width}/${locale}`)
          assert.equal(topMobile.cvVisible, true, `compact CV visible in top bar at ${width}/${locale}`)
          assert.equal(topMobile.cvText, 'CV', `compact CV label at ${width}/${locale}`)
          assert.equal(topMobile.cvHref, expectedCvHref, `CV href matches ${locale} at ${width}`)
          assert.equal(topMobile.cvDownload, true, `CV has download attr at ${width}/${locale}`)
          assert.equal(topMobile.cvAria, expectedCvAria, `CV aria-label matches ${locale} at ${width}`)
          assert.ok(topMobile.cvW >= 44 && topMobile.cvH >= 44, `CV target >= 44px at ${width}/${locale}`)
          assert.equal(topMobile.recText, 'Recruiter', `Recruiter shows text on mobile at ${width}/${locale}`)
          assert.equal(topMobile.recSpanVisible, true, `Recruiter text span visible on mobile at ${width}/${locale}`)
          assert.ok(Math.abs(topMobile.cvH - topMobile.recH) <= 1, `CV (${topMobile.cvH}) and Recruiter (${topMobile.recH}) same height ±1px at ${width}/${locale}`)
          assert.equal(topMobile.fitsRow, true, `DRF, Menu, CV and Recruiter fit in one row without overlap at ${width}/${locale}`)
          assert.equal(topMobile.noMenuCv, true, `no redundant CV inside mobile menu at ${width}/${locale}`)

          await browser.click('.drf-hud-menu > summary')
          await browser.waitFor(`document.querySelector('.drf-hud-menu')?.open === true`, 40)
          const menuCheck = await browser.evaluate(`(() => {
            const panel = document.querySelector('.drf-hud-menu-panel')
            const showcase = document.querySelector('#drf-showcase')
            const col = panel.querySelector('.drf-hud-group .drf-collection-switch')
            const guide = panel.querySelector('.drf-hud-group .drf-guide-switch')
            const audio = panel.querySelector('#drf-audio-toggle')
            const volume = panel.querySelector('#drf-audio-volume')
            const ambient = panel.querySelector('#drf-ambient-toggle')
            const motion = panel.querySelectorAll('input[name="drf-motion"]')
            const quality = panel.querySelectorAll('input[name="drf-quality"]')
            const pR = panel.getBoundingClientRect()
            const sR = showcase.getBoundingClientRect()
            return {
              menuBottom: pR.bottom,
              showcaseTop: sR.top,
              colTop: col.getBoundingClientRect().top,
              guideTop: guide.getBoundingClientRect().top,
              audioPressed: audio?.getAttribute('aria-pressed'),
              hasAll4: !!audio && !!volume && !!ambient && motion.length === 3 && quality.length === 4,
            }
          })()`)
          assert.ok(menuCheck.menuBottom <= menuCheck.showcaseTop, `menu (${menuCheck.menuBottom}) does not overlap showcase (${menuCheck.showcaseTop}) at ${width}/${locale}`)
          assert.ok(Math.abs(menuCheck.colTop - menuCheck.guideTop) <= 2, `Collection and ? side-by-side in menu at ${width}/${locale}`)
          assert.equal(menuCheck.hasAll4, true, `all 4 controls present inside mobile menu gear section at ${width}/${locale}`)
          assert.equal(menuCheck.audioPressed, 'false', `audio stays OFF by default on mobile at ${width}/${locale}`)

          // Opening Collection closes Menu (UX-03).
          await browser.click('.drf-hud-menu-panel .drf-collection-switch')
          await browser.waitFor(`!!document.querySelector('.drf-showcase-dialog') && document.querySelector('.drf-showcase-dialog').contains(document.activeElement)`, 40)
          assert.equal(await browser.evaluate(`document.querySelector('.drf-hud-menu')?.open`), false, `menu closes when opening Collection at ${width}/${locale}`)
          await browser.key('Escape')
          await browser.waitFor(`!document.querySelector('.drf-showcase-dialog')`, 40)

          // Opening Guide closes Menu (UX-03).
          await browser.click('.drf-hud-menu > summary')
          await browser.waitFor(`document.querySelector('.drf-hud-menu')?.open === true`, 40)
          await browser.click('.drf-hud-menu-panel .drf-guide-switch')
          await browser.waitFor(`!!document.querySelector('.drf-guide-dialog') && document.querySelector('.drf-guide-dialog').contains(document.activeElement)`, 40)
          assert.equal(await browser.evaluate(`document.querySelector('.drf-hud-menu')?.open`), false, `menu closes when opening Guide at ${width}/${locale}`)
          await browser.key('Escape')
          await browser.waitFor(`!document.querySelector('.drf-guide-dialog')`, 40)
        }

        // 3. Recruiter Mode opens at top (scrollY ~ 0) with visible <h1>, summary, CV link, and safe scroll-margin-top (UX-01).
        await browser.click('.drf-recruiter-switch')
        await browser.waitFor(`document.querySelector('.drf-ui')?.dataset.viewMode === 'recruiter'`, 60)
        await new Promise(r => setTimeout(r, 200))
        const recruiter = await browser.evaluate(`(() => {
          const h1 = document.querySelector('h1')
          const header = document.querySelector('.drf-header')
          const cv = document.querySelector('.drf-public-cv a[download]')
          const team = document.querySelector('.drf-team-note')
          const h1R = h1.getBoundingClientRect()
          const headR = header.getBoundingClientRect()
          return {
            scrollY: window.scrollY,
            h1Text: h1.textContent?.trim(),
            h1Visible: h1R.top >= headR.bottom - 1 && h1R.bottom <= innerHeight,
            cvVisible: !!cv && cv.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
            teamText: team?.textContent?.trim(),
            overflow: document.documentElement.scrollWidth > innerWidth,
          }
        })()`)
        assert.ok(recruiter.scrollY <= 2, `Recruiter opens near top (scrollY=${recruiter.scrollY}) at ${width}/${locale}`)
        assert.equal(recruiter.h1Text, 'Davi Ramos Ferreira', `Recruiter h1 shows Davi's name at ${width}/${locale}`)
        assert.equal(recruiter.h1Visible, true, `Recruiter h1 visible below sticky header at ${width}/${locale}`)
        assert.equal(recruiter.cvVisible, true, `Recruiter CV button visible on landing at ${width}/${locale}`)
        assert.ok(recruiter.teamText && recruiter.teamText.length > 0, `Recruiter fictional team disclaimer present at ${width}/${locale}`)
        assert.equal(recruiter.overflow, false, `no Recruiter overflow at ${width}/${locale}`)

        // Navigating to a section inside Recruiter does not clip heading focus outline behind sticky header.
        await browser.evaluate(`(() => { const s = document.querySelector('.drf-recruiter-nav select'); s.value = 'pit-wall'; s.dispatchEvent(new Event('change', { bubbles: true })); return true })()`)
        await new Promise(r => setTimeout(r, 200))
        const headingGap = await browser.evaluate(`(() => {
          const h2 = document.getElementById('drf-zone-pit-wall')
          const header = document.querySelector('.drf-header')
          return h2.getBoundingClientRect().top - header.getBoundingClientRect().bottom
        })()`)
        assert.ok(headingGap >= 8, `Recruiter section heading clears sticky header by >=8px (${headingGap.toFixed(1)}px) at ${width}/${locale}`)
      }
    }

    assert.deepEqual(browser.errors, [], 'no console or network errors')
  } finally {
    browser.close()
  }
})
