// M32: Recruiter Mode V1-style layout, visible word budget <= 350 (PT/EN),
// keyboard details expansion, "View all projects", safe external links, and lean garage cards/footer.
import test from 'node:test'
import assert from 'node:assert/strict'
import { portfolioContent } from '../src/content/portfolio.ts'
import { openBrowser } from './cdpBrowser.mjs'

const base = process.env.DRF_M32_URL ?? 'http://127.0.0.1:5175/'

const countVisibleWordsExpr = `(() => {
  const root = document.querySelector('.drf-ui')
  if (!root) return { words: 0, text: '' }
  const clone = root.cloneNode(true)
  const originalEls = [root, ...root.querySelectorAll('*')]
  const cloneEls = [clone, ...clone.querySelectorAll('*')]
  for (let i = originalEls.length - 1; i >= 0; i--) {
    const el = originalEls[i]
    const style = getComputedStyle(el)
    const hiddenByClass = el.classList.contains('drf-sr-only') || el.classList.contains('drf-skip')
    const hidden = el.hidden || style.display === 'none' || style.visibility === 'hidden' || hiddenByClass
    if (hidden) {
      cloneEls[i]?.remove()
      continue
    }
    if (el.tagName === 'DETAILS' && !el.open) {
      const cDet = cloneEls[i]
      if (cDet) {
        for (const child of [...cDet.children]) {
          if (child.tagName !== 'SUMMARY') child.remove()
        }
      }
    }
  }
  for (const sel of clone.querySelectorAll('select')) {
    const idx = sel.selectedIndex >= 0 ? sel.selectedIndex : 0
    const span = document.createElement('span')
    span.textContent = sel.options[idx]?.textContent ?? ''
    sel.replaceWith(span)
  }
  const host = document.createElement('div')
  host.style.cssText = 'position:fixed;left:-99999px;top:0;visibility:visible'
  host.appendChild(clone)
  document.body.appendChild(host)
  const text = (clone.innerText || '').trim()
  host.remove()
  const words = text.split(/\\s+/).filter(Boolean)
  return { words: words.length, text }
})()`

test('M32: Recruiter Mode word budget <= 350 (PT/EN), V1 structure, keyboard details, View all, links and lean garage', { timeout: 240000 }, async () => {
  const browser = await openBrowser(base)
  try {
    // 1. Word count <= 350 and structure across PT and EN on desktop 1440x900.
    await browser.viewport(1440, 900, false)
    for (const locale of ['pt', 'en']) {
      await browser.load(`/?lang=${locale}&mode=recruiter&m32=${locale}#garage`, { reduced: true })

      const audit = await browser.evaluate(`(() => {
        const h1 = document.querySelector('#drf-recruiter-title')
        const header = document.querySelector('.drf-header')
        const h1R = h1.getBoundingClientRect()
        const headR = header.getBoundingClientRect()
        const cards = [...document.querySelectorAll('.drf-recruiter-card')]
        const gridCols = getComputedStyle(document.querySelector('.drf-recruiter-projects')).gridTemplateColumns.split(' ').length
        const actionButtons = [...document.querySelectorAll('.drf-recruiter-actions a.drf-button')]
        const actionHeights = actionButtons.map(a => Math.round(a.getBoundingClientRect().height))
        const allLinks = [...document.querySelectorAll('.drf-recruiter-card-links a, .drf-recruiter-actions a:not([download]), .drf-footer a')]
        const externalLinks = allLinks.filter(a => a.getAttribute('href')?.startsWith('https://'))
        const topMail = document.querySelector('.drf-recruiter-actions a[href="mailto:daviramoswork@gmail.com"]')
        const footerMail = document.querySelector('.drf-footer a[href="mailto:daviramoswork@gmail.com"]')
        const stackChips = [...document.querySelectorAll('.drf-recruiter-stack-grid .drf-chips li')].map(el => el.textContent?.trim())
        const text = document.querySelector('.drf-ui').innerText
        return {
          h1Visible: h1R.top >= headR.bottom - 1 && h1R.bottom <= innerHeight,
          h1Text: h1.textContent?.trim(),
          h1OutlineStyle: getComputedStyle(h1).outlineStyle,
          headline: document.querySelector('.drf-recruiter-headline')?.textContent?.trim(),
          hasStatusStrip: !!document.querySelector('.drf-status-strip'),
          hasTeamNote: !!document.querySelector('.drf-team-note'),
          hasInternalCode: /0[1-5]\\s*\\/\\s*DRF ENGINEERING/.test(text),
          hasReviewedBadge: !!document.querySelector('.drf-recruiter-card .drf-tag'),
          hasFictionText: /Equipe fictícia|Fictional team/.test(text),
          expCards: document.querySelectorAll('.drf-recruiter-exp-card').length,
          initialProjectCount: cards.length,
          gridCols,
          maxCardTags: Math.max(...cards.map(c => c.querySelectorAll(':scope > .drf-chips li').length)),
          stackGroups: document.querySelectorAll('.drf-recruiter-stack-group').length,
          stackChips,
          actionCount: actionButtons.length,
          actionHeightsEqual: actionHeights.length >= 2 && actionHeights.every(h => Math.abs(h - actionHeights[0]) <= 1),
          externalCount: externalLinks.length,
          allExternalSafe: externalLinks.length > 0 && externalLinks.every(a => a.target === '_blank' && a.rel.includes('noopener')),
          topMail: topMail ? { text: topMail.textContent?.trim(), target: topMail.getAttribute('target') } : null,
          footerMail: footerMail ? { text: footerMail.textContent?.trim(), target: footerMail.getAttribute('target') } : null,
          overflow: document.documentElement.scrollWidth > innerWidth,
        }
      })()`)

      assert.equal(audit.h1Visible, true, `h1 visible below sticky header in ${locale}`)
      assert.equal(audit.h1Text, 'Davi Ramos Ferreira')
      assert.equal(audit.h1OutlineStyle, 'none', `h1 has no focus ring on initial load in ${locale}`)
      assert.ok(audit.headline?.includes('Uninassau 2027') && audit.headline?.includes('Recife'), `headline present in ${locale}`)
      assert.equal(audit.hasStatusStrip, false, `no drf-status-strip in ${locale}`)
      assert.equal(audit.hasTeamNote, false, `no drf-team-note in ${locale}`)
      assert.equal(audit.hasInternalCode, false, `no 0X / DRF ENGINEERING in ${locale}`)
      assert.equal(audit.hasReviewedBadge, false, `no reviewed badge on first layer in ${locale}`)
      assert.equal(audit.hasFictionText, false, `no fictional team note in ${locale}`)
      assert.equal(audit.expCards, 1, `single experience card in ${locale}`)
      assert.equal(audit.initialProjectCount, 3, `3 featured projects shown initially in ${locale}`)
      assert.equal(audit.gridCols, 3, `3 columns at 1440 in ${locale}`)
      assert.ok(audit.maxCardTags <= 4, `at most 4 tags per card in ${locale} (got ${audit.maxCardTags})`)
      assert.equal(audit.stackGroups, 4, `4 stack groups in ${locale}`)
      assert.equal(audit.stackChips.includes('Sensores / Sensors'), false, `no bilingual Sensores / Sensors chip in Stack (${locale})`)
      assert.equal(audit.stackChips.includes(locale === 'pt' ? 'Sensores' : 'Sensors'), true, `localized Sensors chip in Stack (${locale})`)
      assert.equal(audit.stackChips.includes(locale === 'pt' ? 'Sensors' : 'Sensores'), false, `other-locale Sensors chip absent in Stack (${locale})`)
      assert.equal(audit.actionHeightsEqual, true, `CV and contact links share equal visual prominence in ${locale}`)
      assert.equal(audit.allExternalSafe, true, `all https links keep target=_blank and rel=noopener in ${locale}`)
      const expectedEmailLabel = locale === 'pt' ? 'E-mail' : 'Email'
      assert.deepEqual(audit.topMail, { text: expectedEmailLabel, target: null }, `top Recruiter Email button has mailto without target _blank in ${locale}`)
      assert.deepEqual(audit.footerMail, { text: expectedEmailLabel, target: null }, `footer Email link has mailto without target _blank in ${locale}`)
      assert.equal(audit.overflow, false, `no horizontal overflow at 1440 in ${locale}`)

      const mouseClick = async selector => {
        const p = await browser.evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
        await browser.command('Input.dispatchMouseEvent', { type: 'mousePressed', ...p, button: 'left', clickCount: 1 })
        await browser.command('Input.dispatchMouseEvent', { type: 'mouseReleased', ...p, button: 'left', clickCount: 1 })
      }
      await mouseClick('#drf-recruiter-title')
      const mouseClickOutline = await browser.evaluate(`getComputedStyle(document.querySelector('#drf-recruiter-title')).outlineStyle`)
      assert.equal(mouseClickOutline, 'none', `clicking h1 with mouse does not show focus ring in ${locale}`)

      const wc = await browser.evaluate(countVisibleWordsExpr)
      assert.ok(wc.words <= 350, `visible Recruiter words in ${locale} must be <= 350 (got ${wc.words})`)

      // 2. Keyboard toggle of "Ver detalhes" / "View details" on the first project card.
      const beforeOpen = await browser.evaluate(`(() => {
        const det = document.querySelector('.drf-recruiter-card .drf-recruiter-details')
        const sum = det.querySelector('summary')
        sum.focus()
        return { open: det.open, focused: document.activeElement === sum }
      })()`)
      assert.equal(beforeOpen.open, false)
      assert.equal(beforeOpen.focused, true)

      await browser.command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' })
      await browser.command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
      await browser.waitFor(`document.querySelector('.drf-recruiter-card .drf-recruiter-details')?.open === true`, 40)

      const detailsText = await browser.evaluate(`document.querySelector('.drf-recruiter-card .drf-recruiter-details-body').innerText`)
      assert.ok(detailsText.includes(portfolioContent.projects[0].problem[locale]), `expanded details show problem in ${locale}`)
      assert.ok(detailsText.includes(portfolioContent.projects[0].results[0][locale]), `expanded details show results in ${locale}`)
      assert.ok(detailsText.includes(portfolioContent.projects[0].decisions[0][locale]), `expanded details show decisions in ${locale}`)
      assert.ok(detailsText.includes(portfolioContent.projects[0].limitations[0][locale]), `expanded details show limitations in ${locale}`)

      await browser.command('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' })
      await browser.command('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 })
      await browser.waitFor(`document.querySelector('.drf-recruiter-card .drf-recruiter-details')?.open === false`, 40)

      // 3. "Ver todos os projetos (N)" expands to all projects and keeps safe repo/demo links.
      await browser.click('#drf-show-all-projects')
      await browser.waitFor(`document.querySelectorAll('.drf-recruiter-card').length === ${portfolioContent.projects.length}`, 40)
      const allCheck = await browser.evaluate(`(() => {
        const links = [...document.querySelectorAll('.drf-recruiter-card-links a')]
        const cards = [...document.querySelectorAll('.drf-recruiter-card')]
        return {
          count: cards.length,
          maxTags: Math.max(...cards.map(c => c.querySelectorAll(':scope > .drf-chips li').length)),
          linkCount: links.length,
          allSafe: links.every(a => a.target === '_blank' && a.rel.includes('noopener')),
        }
      })()`)
      assert.equal(allCheck.count, portfolioContent.projects.length)
      assert.ok(allCheck.maxTags <= 4)
      assert.ok(allCheck.linkCount > 0)
      assert.equal(allCheck.allSafe, true, `all project repo/demo links use target=_blank and rel=noopener in ${locale}`)
    }

    // 4. Mobile 1-column Recruiter + h1 visible on entry + lean garage cards & footer (no fictional team text).
    for (const [width, height] of [[390, 844], [320, 640]]) {
      await browser.viewport(width, height, true)
      await browser.load(`/?lang=pt&mode=immersive&m32=mob-${width}#garage`, { reduced: true })
      const garage = await browser.evaluate(`(() => {
        const fiction = document.querySelector('.drf-hud-fiction')
        const credit = document.querySelector('.drf-hud-credit')
        const toggle = document.querySelector('.drf-showcase-toggle')
        if (toggle?.getAttribute('aria-expanded') === 'false') toggle.click()
        const stackTags = document.querySelectorAll('.drf-program-stack li').length
        const cardEvidence = document.querySelector('.drf-program-identity .drf-program-evidence')
        const links = [...document.querySelectorAll('.drf-program-context-actions a')]
        return {
          hasFiction: !!fiction || /Equipe fictícia/.test(document.querySelector('.drf-hud-status')?.textContent ?? ''),
          creditText: credit?.textContent?.trim(),
          stackTags,
          hasCardEvidence: !!cardEvidence,
          allLinksSafe: links.every(a => a.target === '_blank' && a.rel.includes('noopener')),
          overflow: document.documentElement.scrollWidth > innerWidth,
        }
      })()`)
      assert.equal(garage.hasFiction, false, `no fictional team note in garage footer at ${width}`)
      assert.ok(garage.creditText?.includes('Davi Ramos Ferreira'), `portfolio credit kept at ${width}`)
      assert.ok(garage.stackTags <= 4, `garage card has <= 4 tags at ${width} (got ${garage.stackTags})`)
      assert.equal(garage.hasCardEvidence, false, `no evidence/reviewed stamp on first layer of garage card at ${width}`)
      assert.equal(garage.allLinksSafe, true, `garage card links safe at ${width}`)
      assert.equal(garage.overflow, false, `no garage overflow at ${width}`)

      const switchPos = await browser.evaluate(`(() => { const r = document.querySelector('.drf-recruiter-switch').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
      await browser.command('Input.dispatchMouseEvent', { type: 'mousePressed', ...switchPos, button: 'left', clickCount: 1 })
      await browser.command('Input.dispatchMouseEvent', { type: 'mouseReleased', ...switchPos, button: 'left', clickCount: 1 })
      await browser.waitFor(`document.querySelector('.drf-ui')?.dataset.viewMode === 'recruiter'`, 60)
      await new Promise(r => setTimeout(r, 150))
      const mobRec = await browser.evaluate(`(() => {
        const h1 = document.querySelector('#drf-recruiter-title')
        const header = document.querySelector('.drf-header')
        const h1R = h1.getBoundingClientRect()
        const headR = header.getBoundingClientRect()
        const cols = getComputedStyle(document.querySelector('.drf-recruiter-projects')).gridTemplateColumns.split(' ').length
        return {
          h1Visible: h1R.top >= headR.bottom - 1 && h1R.bottom <= innerHeight,
          h1OutlineStyle: getComputedStyle(h1).outlineStyle,
          cols,
          overflow: document.documentElement.scrollWidth > innerWidth,
        }
      })()`)
      assert.equal(mobRec.h1Visible, true, `Recruiter h1 visible at ${width}`)
      assert.equal(mobRec.h1OutlineStyle, 'none', `Recruiter h1 has no mouse-click focus ring at ${width}`)
      assert.equal(mobRec.cols, 1, `Recruiter project grid is 1 column at ${width}`)
      assert.equal(mobRec.overflow, false, `no Recruiter overflow at ${width}`)
    }

    assert.deepEqual(browser.errors, [], 'no console or network errors')
  } finally {
    await browser.close()
  }
})
