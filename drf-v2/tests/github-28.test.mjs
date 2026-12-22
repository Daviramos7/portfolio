// Fila 28: portfolio aligned with GitHub (19/11) — Budget figures of 18/11, MushMC BedWars ETL as the 2nd highlight,
// private repos removed, Stock Data Pipeline v2 and Atleta Híbrido evidence on main.
// Browser part runs against the compiled preview on 5175 (override with DRF_M28_URL). Set DRF_M28_CAPTURE_DIR to
// keep the prints.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { portfolioContent } from '../src/content/portfolio.ts'
import { openBrowser } from './cdpBrowser.mjs'

const byId = id => portfolioContent.projects.find(item => item.id === id)
const stockRepo = 'https://github.com/Daviramos7/stock_data_pipeline'
const privateNames = /IonicCurrencyConverter|mobile_ticket|LocateMe|crud-sqlite|av2_backend|Endless-Runner-Ninja|Guess-the-Pokemon|VillesBurger|task_manager|task-manager|guess-the-pokemon|Pok[eé]mon/i

test('MushMC BedWars ETL is the second highlight, from the public README only, with no invented figures', () => {
  assert.deepEqual(portfolioContent.projects.slice(0, 2).map(item => item.id), ['recife-public-budget', 'mushmc-bedwars-etl'])
  const project = byId('mushmc-bedwars-etl')
  assert.equal(project.repositoryUrl, 'https://github.com/Daviramos7/Mushmc-bedwars-etl')
  assert.deepEqual(project.technologies, ['Python', 'PySpark', 'Spark SQL', 'Pandas', 'Regex', 'Matplotlib', 'Seaborn'])
  assert.deepEqual(project.results, [])
  assert.deepEqual(project.metricIds, [])
  for (const locale of ['pt', 'en']) {
    const all = [project.summary, project.problem, ...project.decisions].map(item => item[locale]).join(' ')
    assert.match(all, /Windows-1252/); assert.match(all, /UTF-8/); assert.match(all, /match_id/); assert.match(all, /winutils\.exe/)
    // Only the Minecraft version and the encodings carry digits: the README publishes no performance figures.
    assert.doesNotMatch(all.replace(/1\.8\.9|Windows-1252|UTF-8/g, ''), /\d/)
  }
  const readme = portfolioContent.evidence.find(item => item.id === 'mushmc-readme')
  assert.equal(readme.publicUrl, 'https://github.com/Daviramos7/Mushmc-bedwars-etl/blob/main/README.md')
  assert.ok(project.evidenceIds.includes('mushmc-readme'))
  assert.ok(project.relatedZones.includes('strategy-room'))
})

test('Stock Data Pipeline v2 uses the v2.0.0 README figures, technical stories, updated stack and disclaimer', () => {
  const project = byId('stock-data-pipeline')
  assert.deepEqual(project.title, { pt: 'Stock Data Pipeline', en: 'Stock Data Pipeline' })
  assert.deepEqual(project.subtitle, { pt: 'Pipeline diário de cotações B3/EUA', en: 'Daily B3/US market data pipeline' })
  assert.equal(project.summary.pt, 'Do dado bruto ao dashboard: camadas bronze/silver/gold, dbt, orquestração diária e alertas automáticos, a custo zero.')
  assert.equal(project.summary.en, 'From raw data to dashboard: bronze/silver/gold layers, dbt, daily orchestration and automated alerts, at zero cost.')
  assert.deepEqual(project.highlights.map(item => item.pt), [
    'Pregão incompleto detectado e reexecutado',
    'Data do fechamento sempre visível',
    'Alertas via GitHub Issues',
  ])
  assert.deepEqual(project.highlights.map(item => item.en), [
    'Incomplete trading days detected and re-run',
    'Close date always shown',
    'Alerts as GitHub Issues',
  ])
  assert.equal(project.results.length, 4)
  assert.equal(project.results[0].pt, '10 ativos · 29.800 linhas no gold desde 2015 · 9,15 s por execução (run de 12/12/2026) · dbt 44 PASS / 1 WARN / 0 ERROR · 202 testes (14/12/2026)')
  assert.equal(project.results[0].en, '10 tickers · 29,800 gold rows since 2015 · 9.15 s per run (run of 2026-12-12) · dbt 44 PASS / 1 WARN / 0 ERROR · 202 tests (2026-12-14)')
  assert.match(project.results[2].pt, /Issue #8[\s\S]*6 confirmados[\s\S]*NVDA[\s\S]*23\/11\/2026[\s\S]*3 sem fonte[\s\S]*MGLU3/)
  assert.match(project.results[2].en, /Issue #8[\s\S]*6 confirmed[\s\S]*NVDA[\s\S]*2026-11-23[\s\S]*3 without a source[\s\S]*MGLU3/)
  assert.match(project.results[3].pt, /08\/12 e 12\/12[\s\S]*6 tickers da B3[\s\S]*calendário[\s\S]*reexecuta/)
  assert.match(project.results[3].en, /2026-12-08 and 2026-12-12[\s\S]*6 B3 tickers[\s\S]*calendar[\s\S]*re-runs/)
  assert.deepEqual(project.technologies, ['Python', 'yfinance', 'dbt', 'DuckDB', 'GitHub Actions', 'Streamlit'])
  assert.match(project.limitations[0].pt, /particionar o gold por ativo/)
  assert.doesNotMatch(project.limitations[0].pt, /título das Issues/)
  assert.match(project.limitations[0].en, /partition gold by ticker/)
  assert.doesNotMatch(project.limitations[0].en, /Issue title/)
  assert.deepEqual(project.notice, { pt: 'Projeto educacional. Não é recomendação de investimento.', en: 'Educational project. Not investment advice.' })
  assert.equal(project.repositoryUrl, stockRepo)
  assert.equal(project.recruiterBrief.length, 3)
  assert.match(project.recruiterBrief[0].pt, /^Stock Data Pipeline — /); assert.match(project.recruiterBrief[1].en, /^Shows: /); assert.match(project.recruiterBrief[2].en, /^Highlight: /)
  assert.doesNotMatch(JSON.stringify(project), /111 tests|111 testes|29,7 mil|29\.7k|22\/11\/2026|2026-11-22|em tempo real, e é|Pandas|NumPy|Plotly/)
  assert.deepEqual(project.metricIds, [])
  assert.deepEqual(project.evidenceIds, ['stock-v2-readme'])
  const readmeEvidence = portfolioContent.evidence.find(item => item.id === 'stock-v2-readme')
  assert.equal(readmeEvidence.publicUrl, `${stockRepo}/blob/main/README.md`)
  assert.equal(readmeEvidence.checkedAt, '2026-12-14')
  assert.equal(readmeEvidence.revision, '077b449')
  assert.doesNotMatch(readmeEvidence.label.pt, /Documento do autor/)
  assert.doesNotMatch(readmeEvidence.label.en, /Author doc/)
  assert.ok(!portfolioContent.metrics.some(item => item.id === 'stock-calculation-100k'))
  assert.ok(!portfolioContent.evidence.some(item => ['stock-readme', 'audit-stock'].includes(item.id)))
})

test('private repositories are gone from content, scene catalogue and every app source file', async () => {
  assert.equal(byId('task-manager'), undefined); assert.equal(byId('guess-the-pokemon'), undefined)
  assert.ok(!portfolioContent.evidence.some(item => ['audit-task', 'audit-pokemon'].includes(item.id)))
  assert.doesNotMatch(JSON.stringify(portfolioContent), privateNames)
  const files = []
  const walk = async dir => { for (const entry of await readdir(dir, { withFileTypes: true })) { const path = join(dir, entry.name); if (entry.isDirectory()) await walk(path); else if (/\.(ts|tsx|css|html|json)$/.test(entry.name)) files.push(path) } }
  await walk(new URL('../src', import.meta.url).pathname.replace(/^\/(\w:)/, '$1'))
  files.push(new URL('../index.html', import.meta.url).pathname.replace(/^\/(\w:)/, '$1'))
  for (const file of files) assert.doesNotMatch(await readFile(file, 'utf8'), privateNames, file)
})

test('Atleta Híbrido stays a full-stack app and its evidence points at main', () => {
  const project = byId('atleta-hibrido')
  assert.ok(project.technologies.includes('React') && !project.technologies.includes('PySpark'))
  const urls = Object.fromEntries(portfolioContent.evidence.filter(item => ['atleta-readme', 'atleta-bridge'].includes(item.id)).map(item => [item.id, item.publicUrl]))
  assert.deepEqual(urls, { 'atleta-readme': 'https://github.com/Daviramos7/AtletaHib/blob/main/README.md', 'atleta-bridge': 'https://github.com/Daviramos7/AtletaHib/blob/main/android_bridge/README.md' })
})

test('browser: Stock links in Recruiter Mode (1440 / 390 / 320) and in the 320 phone reading panel; MushMC listed', { timeout: 240000 }, async () => {
  const base = process.env.DRF_M28_URL ?? 'http://127.0.0.1:5175/'
  const dir = process.env.DRF_M28_CAPTURE_DIR
  if (dir) await mkdir(dir, { recursive: true })
  const b = await openBrowser(base)
  const shot = async name => { if (!dir) return; await b.evaluate(`Promise.all(document.getAnimations().map(a => a.finished.catch(() => {}))).then(() => true)`); await b.frames(); await writeFile(`${dir}/${name}.png`, Buffer.from(await b.screenshot(), 'base64')) }
  // Every link inside `scope` pointing at the Stock repo/demo: href, visible, fully inside the viewport width.
  const links = scope => b.evaluate(`(() => { const root = ${scope}; if (!root) return null
    return [...root.querySelectorAll('a[href]')].map(a => { const r = a.getBoundingClientRect(); return { href: a.href, text: a.textContent.trim(), inside: r.width > 0 && r.left >= 0 && r.right <= innerWidth + .5 } }) })()`)
  try {
    for (const [width, height, mobile] of [[1440, 900, false], [390, 844, true], [320, 640, true]]) for (const lang of ['pt', 'en']) {
      await b.viewport(width, height, mobile)
      await b.load(`/?lang=${lang}&mode=recruiter#garage`)
      await b.waitFor(`!!document.querySelector('#drf-show-all-projects')`)
      await b.click('#drf-show-all-projects')
      const card = `document.getElementById('drf-project-stock-data-pipeline')?.closest('.drf-project-card')`
      await b.waitFor(`!!${card}`)
      const found = await links(card)
      assert.ok(found.some(link => link.href === stockRepo && link.inside), `${width} ${lang} repo link ${JSON.stringify(found)}`)
      assert.ok(found.some(link => /streamlit\.app/.test(link.href) && link.inside), `${width} ${lang} demo link`)
      await b.evaluate(`(() => { const el = (${card}).querySelector('.drf-recruiter-details'); el.open = true; return true })()`)
      const brief = await b.evaluate(`${card}.querySelector('.drf-recruiter-brief').innerText`)
      assert.match(brief, lang === 'pt' ? /Prova: .*\n?[\s\S]*Destaque: [\s\S]*Não é recomendação de investimento/ : /Shows: [\s\S]*Highlight: [\s\S]*Not investment advice/)
      assert.ok(await b.evaluate(`document.documentElement.scrollWidth <= innerWidth`), `${width} ${lang} no horizontal overflow`)
      assert.ok(await b.evaluate(`!!document.getElementById('drf-project-mushmc-bedwars-etl')`), 'MushMC card in Recruiter')
      assert.equal(await b.evaluate(`document.querySelectorAll('.drf-project-card').length`), portfolioContent.projects.length)
      await b.evaluate(`${card}.scrollIntoView({ block: 'start' }); true`)
      await shot(`recruiter-stock-${width}-${lang}`)
    }
    // Phone 320 immersive: open the Stock case from the program sheet and check the links in the reading panel.
    for (const lang of ['pt', 'en']) {
      await b.viewport(320, 640, true)
      await b.load(`/?lang=${lang}&mode=immersive#garage/stock-data-pipeline`)
      await b.click('.drf-program-context button')
      await b.waitFor(`!!document.querySelector('#drf-reading-title')`)
      const panel = `document.querySelector('#drf-reading-title').closest('[role="dialog"], section, aside, .drf-reading')`
      assert.equal(await b.evaluate(`document.querySelector('#drf-reading-title').textContent`), 'Stock Data Pipeline')
      const found = await links(panel)
      assert.ok(found?.some(link => link.href === stockRepo), `320 ${lang} immersive repo link ${JSON.stringify(found)}`)
      await b.evaluate(`(${panel}).querySelector('a[href="${stockRepo}"]').scrollIntoView({ block: 'center' }); true`); await b.frames()
      assert.ok((await links(panel)).some(link => link.href === stockRepo && link.inside), `320 ${lang} repo link inside the viewport`)
      const text = await b.evaluate(`(${panel}).textContent`)
      assert.match(text, lang === 'pt' ? /Pipeline diário de cotações B3\/EUA[\s\S]*29\.800 linhas no gold[\s\S]*44 PASS \/ 1 WARN \/ 0 ERROR[\s\S]*202 testes \(14\/12\/2026\)/ : /Daily B3\/US market data pipeline[\s\S]*29,800 gold rows[\s\S]*44 PASS \/ 1 WARN \/ 0 ERROR[\s\S]*202 tests \(2026-12-14\)/)
      await shot(`immersive-stock-320-${lang}`)
    }
    assert.deepEqual(b.errors, [])
  } finally { await b.close() }
})
