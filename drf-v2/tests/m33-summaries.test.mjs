// M33: short project summaries fit in at most 2 lines on every Recruiter card at 1440 (PT/EN, "View all" open),
// and Horta Inteligente links its public repository.
// The card summary has -webkit-line-clamp: 2, so its rendered box is always <= 2 lines. The check measures the
// text with the clamp removed, so a summary that is being truncated fails instead of passing silently.
import test from 'node:test'
import assert from 'node:assert/strict'
import { portfolioContent } from '../src/content/portfolio.ts'
import { openBrowser } from './cdpBrowser.mjs'

const base = process.env.DRF_M33_URL ?? 'http://127.0.0.1:5175/'
const hortaRepo = 'https://github.com/Daviramos7/horta-inteligente-esp32'

// Approved by Davi (M33). Checked against the final catalogue, after applyAuditEvidence, so an override elsewhere fails.
const approved = {
  'recife-public-budget': ['Pipeline, API e agente de IA que respondem sobre o orçamento do Recife sem inventar números.', 'Pipeline, API and AI agent answering questions on Recife\'s budget without making up numbers.'],
  'mushmc-bedwars-etl': ['ETL que transforma logs de partidas de BedWars em tabelas, CSV e gráficos automáticos.', 'ETL turning raw BedWars match logs into analytical tables, CSV and automatic charts.'],
  'municipal-revenue-platform': ['Estudo de caso de uma plataforma de ingestão e análise de receitas municipais, com dashboards.', 'Case study of a municipal revenue ingestion and analytics platform, with dashboards.'],
  'atleta-hibrido': ['App que reúne treino, alimentação, hidratação e recuperação, com registros manuais e importados.', 'App bringing training, nutrition, hydration and recovery together, from manual and imported records.'],
  'brasilscore': ['App acadêmico em grupo pra consultar clubes e a classificação da Série A.', 'Group academic app to browse clubs and the Brazilian Série A table.'],
  'horta-inteligente': ['Irrigação automática com ESP32: sensores decidem a rega, com painéis local e online via MQTT.', 'Automatic ESP32 irrigation: sensors decide when to water, with local and online MQTT dashboards.'],
  'spfc-analysis': ['Automação que coleta estatísticas públicas do SPFC e gera análises por 90 minutos, CSV e gráficos.', 'Automation collecting public SPFC stats into per-90 analysis, CSV and charts.'],
}

test('M33: final catalogue carries the approved short summaries and the Horta repository', () => {
  for (const [id, [pt, en]] of Object.entries(approved)) {
    const project = portfolioContent.projects.find(item => item.id === id)
    assert.deepEqual({ pt: project.summary.pt, en: project.summary.en }, { pt, en }, `approved summary for ${id}`)
  }
  assert.equal(portfolioContent.projects.find(item => item.id === 'horta-inteligente').repositoryUrl, hortaRepo)
})

const measureExpr =`(() => [...document.querySelectorAll('.drf-recruiter-card')].map(card => {
  const p = card.querySelector('.drf-recruiter-card-summary')
  const lineHeight = parseFloat(getComputedStyle(p).lineHeight)
  const clamped = { client: p.clientHeight, scroll: p.scrollHeight }
  const previous = p.getAttribute('style')
  p.style.setProperty('display', 'block')
  p.style.setProperty('-webkit-line-clamp', 'unset')
  p.style.setProperty('overflow', 'visible')
  const height = p.getBoundingClientRect().height
  if (previous === null) p.removeAttribute('style')
  else p.setAttribute('style', previous)
  const repo = [...card.querySelectorAll('.drf-recruiter-card-links a')].find(a => a.href.startsWith('https://github.com/'))
  return {
    id: card.dataset.projectId,
    text: p.textContent,
    lineHeight,
    height,
    clamped,
    repo: repo ? { href: repo.href, target: repo.target, rel: repo.rel } : null,
  }
}))()`

test('M33: Recruiter card summaries fit in <= 2 lines at 1440 (PT/EN) and Horta links its repository', { timeout: 120000 }, async () => {
  const browser = await openBrowser(base)
  try {
    await browser.viewport(1440, 900, false)
    for (const locale of ['pt', 'en']) {
      await browser.load(`/?lang=${locale}&mode=recruiter&m33=${locale}#garage`, { reduced: true })
      await browser.click('#drf-show-all-projects')
      await browser.waitFor(`document.querySelectorAll('.drf-recruiter-card').length === ${portfolioContent.projects.length}`, 40)

      const cards = await browser.evaluate(measureExpr)
      assert.equal(cards.length, portfolioContent.projects.length, `all projects listed in ${locale}`)
      for (const card of cards) {
        const project = portfolioContent.projects.find(item => item.id === card.id)
        assert.equal(card.text, project.summary[locale], `card shows the catalogue summary for ${card.id} in ${locale}`)
        assert.ok(card.lineHeight > 0, `line-height resolved for ${card.id} in ${locale}`)
        assert.ok(card.height <= 2 * card.lineHeight + 1,
          `${card.id} summary fits in <= 2 lines in ${locale} (height ${card.height}, line-height ${card.lineHeight})`)
        assert.ok(card.clamped.scroll <= card.clamped.client + 1,
          `${card.id} summary is not truncated by the clamp in ${locale} (${JSON.stringify(card.clamped)})`)
      }

      const horta = cards.find(card => card.id === 'horta-inteligente')
      assert.deepEqual(horta.repo && { href: horta.repo.href, target: horta.repo.target },
        { href: hortaRepo, target: '_blank' }, `Horta card links its repository in ${locale}`)
      assert.ok(horta.repo.rel.includes('noopener'), `Horta repository link keeps rel=noopener in ${locale}`)
    }
    assert.deepEqual(browser.errors, [], 'no console or network errors')
  } finally {
    await browser.close()
  }
})
