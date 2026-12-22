// M34: Horta Inteligente content update — removes pending-evidence stamp and unconfirmed limitations,
// sets exact PT/EN problem and evidence, and verifies no empty limitations heading renders on the card.
import test from 'node:test'
import assert from 'node:assert/strict'
import { portfolioContent } from '../src/content/portfolio.ts'
import { openBrowser } from './cdpBrowser.mjs'

const base = process.env.DRF_M34_URL ?? 'http://127.0.0.1:5175/'

const expectedProblem = {
  pt: 'Protótipo que rega sozinho um vaso de cacto: o ESP32 lê a umidade do solo, a temperatura e a umidade do ar e aciona uma minibomba por relé. A rega funciona sem internet, e um painel online via MQTT mostra os dados e permite regar à distância.',
  en: 'A prototype that waters a potted cactus on its own. An ESP32 reads soil moisture, air temperature and humidity, then drives a mini pump through a relay. Watering works offline, and an online MQTT panel shows live data and allows remote watering.',
}

const expectedEvidence = {
  pt: 'Código, esquema de ligação e painéis no repositório público (README com lógica de rega, tópicos MQTT e limitações).',
  en: 'Firmware, wiring and dashboards in the public repository (README covers watering logic, MQTT topics and limitations).',
}

test('M34: Horta Inteligente catalogue entry has reviewed status, empty limitations, and exact problem/evidence', () => {
  const horta = portfolioContent.projects.find(item => item.id === 'horta-inteligente')
  assert.ok(horta)
  assert.equal(horta.contentStatus, 'reviewed')
  assert.deepEqual(horta.limitations, [])
  assert.deepEqual(horta.problem, expectedProblem)
  const source = portfolioContent.evidence.find(item => item.id === 'horta-user-brief')
  assert.ok(source)
  assert.deepEqual(source.label, expectedEvidence)
})

test('M34: Horta card and dossier omit pending badge and empty limitations section, showing updated problem and evidence (PT/EN)', { timeout: 120000 }, async () => {
  const browser = await openBrowser(base)
  try {
    await browser.viewport(1440, 900, false)
    for (const locale of ['pt', 'en']) {
      await browser.load(`/?lang=${locale}&mode=recruiter&m34=rec-${locale}#garage`, { reduced: true })
      await browser.click('#drf-show-all-projects')
      await browser.waitFor(`!!document.querySelector('[data-project-id="horta-inteligente"]')`, 40)
      const card = await browser.evaluate(`(() => {
        const el = document.querySelector('[data-project-id="horta-inteligente"]')
        const det = el.querySelector('.drf-recruiter-details')
        det.open = true
        return {
          text: el.innerText,
          hasCallout: !!el.querySelector('.drf-callout'),
        }
      })()`)
      assert.equal(card.hasCallout, false, `Horta Recruiter card has no limitations callout in ${locale}`)
      assert.doesNotMatch(card.text, /Limites e pendências|Limits and pending verification|Documentação em validação|Documentation being verified|não confirmados|remain unconfirmed|material pendente|materials pending/i)
      assert.ok(card.text.includes(expectedProblem[locale]), `Horta Recruiter card shows exact problem in ${locale}`)
      assert.ok(card.text.includes(expectedEvidence[locale]), `Horta Recruiter card shows exact evidence in ${locale}`)

      await browser.load(`/?lang=${locale}&mode=immersive&m34=dos-${locale}#garage/horta-inteligente`, { reduced: true })
      await browser.click('#drf-inspect')
      await browser.waitFor(`!!document.querySelector('#drf-reading')`, 40)
      const dossier = await browser.evaluate(`(() => {
        const reading = document.querySelector('#drf-reading')
        return {
          text: reading.innerText,
          hasEngineeringTab: !!reading.querySelector('[data-case-tab="engineering"]'),
          pendingStamp: reading.querySelector('.drf-program-evidence')?.dataset.pending ?? null,
        }
      })()`)
      assert.equal(dossier.pendingStamp, 'false', `Horta dossier stamp is not pending in ${locale}`)
      assert.equal(dossier.hasEngineeringTab, false, `Horta dossier hides empty Engineering/limitations tab in ${locale}`)
      assert.doesNotMatch(dossier.text, /Documentação em validação|Documentation being verified|Limites e pendências|Limits and pending verification/i)
      assert.ok(dossier.text.includes(expectedProblem[locale]), `Horta dossier shows exact problem in ${locale}`)

      await browser.click('[data-case-tab="evidence"]')
      await browser.waitFor(`!!document.querySelector('[data-source-selected="horta-user-brief"]')`, 40)
      const evidenceText = await browser.evaluate(`document.querySelector('#drf-reading').innerText`)
      assert.ok(evidenceText.includes(expectedEvidence[locale]), `Horta dossier evidence tab shows exact text in ${locale}`)
    }
    assert.deepEqual(browser.errors, [], 'no console or network errors')
  } finally {
    await browser.close()
  }
})
