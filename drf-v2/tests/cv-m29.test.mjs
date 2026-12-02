// M29: always-reachable bilingual CV download button (1440/390/320 across all 5 stations),
// bilingual PDFs on disk/HTTP, and mobile-only scene adjustments without touching desktop 1440.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { cvUrlFor, portfolioContent } from '../src/content/portfolio.ts'
import { easterEggModels, mobileEggPositions } from '../src/scene/garage/easterEggs.ts'
import { openBrowser } from './cdpBrowser.mjs'

const expectedCv = {
  pt: '/cv/Davi-Ramos-Ferreira-public-2026.pdf',
  en: '/cv/Davi-Ramos-Ferreira-public-2026-en.pdf',
}
const expectedAria = {
  pt: 'Baixar currículo (PDF)',
  en: 'Download résumé (PDF)',
}
const zones = ['garage', 'telemetry', 'pit-wall', 'driver-profile', 'strategy-room']

test('both public CV PDFs exist, are non-empty valid PDFs, and match PT/EN cvUrl resolution', async () => {
  assert.equal(cvUrlFor(portfolioContent.profile, 'pt'), expectedCv.pt)
  assert.equal(cvUrlFor(portfolioContent.profile, 'en'), expectedCv.en)
  for (const locale of ['pt', 'en']) {
    const file = await readFile(new URL('../public' + expectedCv[locale], import.meta.url))
    assert.ok(file.byteLength > 1000, `${locale} PDF is non-empty (${file.byteLength} bytes)`)
    assert.equal(file.subarray(0, 5).toString('ascii'), '%PDF-', `${locale} PDF has valid header`)
  }
})

test('music corner models are grounded and mobile-only positions cover the four phone props', () => {
  for (const id of ['case-guitarra', 'guitarra']) {
    const spec = easterEggModels.find(item => item.id === id)
    assert.equal(spec?.ground, true, `${id} sits grounded on the floor`)
  }
  for (const id of ['caneca', 'post-it', 'cachecol', 'setlists']) {
    assert.ok(Array.isArray(mobileEggPositions[id]) && mobileEggPositions[id].length === 3, `${id} has mobile position`)
  }
})

test('CV button is visible across all 5 stations at 1440, 390 and 320 with correct PT/EN hrefs', { timeout: 240000 }, async () => {
  const base = process.env.DRF_CV_URL ?? 'http://127.0.0.1:5175/'
  const browser = await openBrowser(base)
  try {
    // Verify both PDFs are served over HTTP with non-empty bodies.
    await browser.viewport(1440, 900, false)
    await browser.load('/?lang=pt&mode=immersive#garage', { reduced: true })
    for (const locale of ['pt', 'en']) {
      const check = await browser.evaluate(`fetch(${JSON.stringify(expectedCv[locale])}).then(async r => ({ status: r.status, size: (await r.arrayBuffer()).byteLength }))`)
      assert.equal(check.status, 200, `${locale} PDF HTTP 200`)
      assert.ok(check.size > 1000, `${locale} PDF HTTP non-empty`)
    }

    for (const [width, height] of [[1440, 900], [390, 844], [320, 844]]) {
      const mobile = width < 1000
      await browser.viewport(width, height, mobile)
      for (const locale of ['pt', 'en']) {
        await browser.load(`/?lang=${locale}&mode=immersive&cv=${width}-${locale}#garage`, { reduced: true })
        for (let i = 0; i < zones.length; i++) {
          const zone = zones[i]
          if (i > 0) {
            await browser.click(`.drf-hud-nav button:nth-child(${i + 1})`)
            await browser.waitFor(`document.querySelector("[data-scene-root]")?.dataset.sceneZone === ${JSON.stringify(zone)}`, 80)
            await browser.frames()
          }
          if (mobile) {
            await browser.evaluate(`document.querySelector('.drf-hud-menu').open = true; true`)
            await browser.frames()
          }
          const info = await browser.evaluate(`(() => {
            const mobile = ${mobile}
            const link = document.querySelector(mobile ? '.drf-hud-menu-panel a.drf-cv-switch' : '.drf-hud-tools a.drf-cv-switch')
            if (!link) return null
            const rect = link.getBoundingClientRect()
            const panel = document.querySelector('.drf-hud-menu-panel')
            const peers = mobile ? [] : ['.drf-collection-switch', '.drf-guide-switch', '.drf-recruiter-switch']
              .map(sel => document.querySelector('.drf-hud-tools ' + sel)?.getBoundingClientRect())
              .filter(Boolean)
            const overlapsPeer = peers.some(p => rect.left < p.right - 0.5 && rect.right > p.left + 0.5 && rect.top < p.bottom - 0.5 && rect.bottom > p.top + 0.5)
            return {
              visible: link.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
              text: link.textContent?.trim(),
              href: link.getAttribute('href'),
              download: link.hasAttribute('download'),
              ariaLabel: link.getAttribute('aria-label'),
              width: rect.width,
              height: rect.height,
              insideViewport: rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth + 0.5 && rect.bottom <= innerHeight + 0.5,
              firstInMenu: mobile ? panel?.firstElementChild === link : true,
              overlapsPeer,
              overflow: document.documentElement.scrollWidth > innerWidth,
            }
          })()`)
          assert.ok(info, `CV link exists at ${width}/${locale}/${zone}`)
          assert.equal(info.visible, true, `CV link visible at ${width}/${locale}/${zone}`)
          assert.equal(info.text, 'CV', `CV label at ${width}/${locale}/${zone}`)
          assert.equal(info.href, expectedCv[locale], `CV href at ${width}/${locale}/${zone}`)
          assert.equal(info.download, true, `CV download attr at ${width}/${locale}/${zone}`)
          assert.equal(info.ariaLabel, expectedAria[locale], `CV aria-label at ${width}/${locale}/${zone}`)
          assert.ok(info.width >= 44 && info.height >= 44, `CV target >= 44px at ${width}/${locale}/${zone} (${info.width}x${info.height})`)
          assert.equal(info.insideViewport, true, `CV inside viewport at ${width}/${locale}/${zone}`)
          assert.equal(info.firstInMenu, true, `CV first item in mobile menu at ${width}/${locale}/${zone}`)
          assert.equal(info.overlapsPeer, false, `CV does not overlap toolbar peers at ${width}/${locale}/${zone}`)
          assert.equal(info.overflow, false, `no horizontal overflow at ${width}/${locale}/${zone}`)
          if (mobile) {
            await browser.evaluate(`document.querySelector('.drf-hud-menu').open = false; true`)
            await browser.frames()
          }
        }
      }
    }

    // Recruiter Mode and driver-profile reading sheet also respect PT/EN CV href.
    await browser.viewport(1440, 900, false)
    for (const locale of ['pt', 'en']) {
      await browser.load(`/?lang=${locale}&mode=immersive#driver-profile`, { reduced: true })
      await browser.click('#drf-inspect')
      await browser.waitFor(`!!document.querySelector('#drf-reading a[download]')`, 80)
      assert.equal(await browser.evaluate(`document.querySelector('#drf-reading a[download]')?.getAttribute('href')`), expectedCv[locale], `driver-profile sheet CV href in ${locale}`)
      await browser.load(`/?lang=${locale}&mode=recruiter#garage`, { reduced: true })
      assert.equal(await browser.evaluate(`document.querySelector('.drf-public-cv a[download]')?.getAttribute('href')`), expectedCv[locale], `Recruiter Mode CV href in ${locale}`)
    }

    assert.deepEqual(browser.errors, [], 'no console or network errors')
  } finally {
    browser.close()
  }
})
