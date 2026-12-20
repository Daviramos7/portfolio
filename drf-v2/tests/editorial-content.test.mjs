import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { portfolioContent } from '../src/content/portfolio.ts'

test('owner-confirmed contact and education are bilingual and public CV stays unchanged', () => {
  const profile = portfolioContent.profile
  assert.equal(profile.contactLinks.find(link => link.id === 'linkedin').url, 'https://www.linkedin.com/in/daviramosferreira')
  assert.deepEqual(profile.contactLinks.find(link => link.id === 'email'), { id: 'email', label: { pt: 'E-mail', en: 'Email' }, url: 'mailto:daviramoswork@gmail.com' })
  assert.match(profile.education[0].pt, /6º período.*dezembro de 2027/)
  assert.match(profile.education[0].en, /6th semester.*December 2027/)
  assert.equal(profile.cvUrl, '/cv/Davi-Ramos-Ferreira-public-2026.pdf')
})

test('audited and rewritten cases retain useful detail, bounded claims and unknown contribution', () => {
  const ids = ['atleta-hibrido', 'brasilscore', 'stock-data-pipeline', 'spfc-analysis', 'mushmc-bedwars-etl']
  for (const id of ids) {
    const project = portfolioContent.projects.find(item => item.id === id)
    assert.equal(project.contribution, null)
    for (const locale of ['pt', 'en']) {
      assert.ok(project.summary[locale].length > 50)
      assert.ok(project.problem[locale])
      assert.ok(project.decisions[0][locale].length > 60)
      assert.ok(project.limitations[0][locale].length < 370)
      assert.doesNotMatch(project.limitations[0][locale], /PASS|FAIL|KiB|ANSI/)
    }
  }
  assert.match(portfolioContent.projects.find(item => item.id === 'brasilscore').decisions[0].en, /without an implemented screen/)
})

test('Recife Public Budget leads the catalogue with the dossier figures verbatim and the single-run caveat', () => {
  const project = portfolioContent.projects[0]
  assert.equal(project.id, 'recife-public-budget')
  assert.equal(project.title.pt, 'Orçamento Público do Recife: dados prontos para agentes de IA')
  assert.equal(project.title.en, 'Recife Public Budget: data ready for AI agents')
  assert.equal(project.demoUrl, 'https://orcamento-recife.streamlit.app')
  assert.equal(project.repositoryUrl, 'https://github.com/Daviramos7/orcamento-publico-recife')
  assert.deepEqual(project.technologies, ['Python', 'PySpark', 'dbt', 'PostgreSQL', 'FastAPI', 'LLM tool calling', 'RAG', 'pgvector', 'Streamlit', 'Docker', 'GitHub Actions', 'Supabase'])
  assert.equal(project.results.length, 3)
  const pt = [project.problem.pt, ...project.decisions.map(item => item.pt), ...project.results.map(item => item.pt)].join(' ')
  const en = [project.problem.en, ...project.decisions.map(item => item.en), ...project.results.map(item => item.en)].join(' ')
  for (const figure of ['86 MB', '132 mil registros', '86 testes de dados', '13 endpoints', '644 páginas', 'de 4/10 para 9/10', 'kappa de Cohen 1,00', '97,1% de acerto com Gemini e 100% com um modelo local de 7B', '35 perguntas', 'de 90% para 76,7%', 'limite de 2 min em produção passou a rodar em 2,7 s']) assert.ok(pt.includes(figure), figure)
  for (const figure of ['86 MB', '132k records', '86 data tests', '13 endpoints', '644 pages', 'from 4/10 to 9/10', 'Cohen\'s kappa 1.00', '97.1% accuracy with Gemini and 100% with a local 7B model', '35 questions', 'from 90% to 76.7%', '2-minute timeout in production now runs in 2.7 s', 'SQL ground truth']) assert.ok(en.includes(figure), figure)
  assert.equal(project.limitations[0].pt, 'Números atuais de 1 rodada por modelo na versão final da API: Gemini 3.5 Flash-Lite 97,1% e qwen2.5:7b 100% (97,1% sem o guardrail). Os 35 casos foram escritos por mim e várias correções vieram depois de ver o erro, então não é uma medida de confiabilidade geral. Evals com 3 repetições ainda não rodados.')
  assert.equal(project.limitations[0].en, 'Current figures come from 1 run per model on the final API: Gemini 3.5 Flash-Lite 97.1% and qwen2.5:7b 100% (97.1% without the guardrail). I wrote the 35 cases and several fixes came after seeing failures, so this is not a general reliability measure. Evals with 3 repetitions have not been run yet.')
  assert.doesNotMatch(JSON.stringify(project), /1[02] consultas|1[02] queries|96,7|96\.7|30 perguntas|30 questions/)
  assert.deepEqual(project.metricIds, [])
  assert.doesNotMatch(JSON.stringify(project), /sefaz/i)
  // Outcomes are only stated where a source documents them: the budget dossier and the owner's Stock v2 doc.
  assert.deepEqual(portfolioContent.projects.filter(item => item.results.length > 0).map(item => item.id), ['recife-public-budget', 'stock-data-pipeline'])
})

test('audit metrics, evidence identifiers, source classifications and benchmark conditions are immutable in this editorial revision', () => {
  const source = readFileSync(new URL('../src/content/auditEvidence.ts', import.meta.url), 'utf8').replaceAll('\r\n', '\n')
  const prefix = source.split('const updates:')[0]
  assert.equal(createHash('sha256').update(prefix).digest('hex'), 'a7c89f16c0816033bd85c9acdf53a37ddb3992a4a4db99c2d67a224159622207') // fila 28: Stock v1 metric and private-repo audits removed
})

test('the old PySpark audit card is gone and survives only as the Recife Public Budget origin line', () => {
  assert.equal(portfolioContent.projects.some(item => item.id === 'public-expenditure-big-data'), false)
  assert.doesNotMatch(JSON.stringify(portfolioContent.projects), /Auditoria de Despesas Públicas|Public Expenditure Audit/)
  assert.ok(portfolioContent.metrics.every(metric => portfolioContent.projects.some(item => item.id === metric.projectId)))
  assert.ok(portfolioContent.evidence.every(item => item.id !== 'audit-pyspark'))
  const budget = portfolioContent.projects[0]
  assert.equal(budget.decisions.length, 2)
  assert.match(budget.decisions[1].pt, /^Começou como um notebook PySpark de auditoria das despesas de 2023.*analise-despesas-recife-pyspark.*evoluiu para pipeline, API e agente.$/)
  assert.match(budget.decisions[1].en, /^It started as a PySpark notebook.*2023.*analise-despesas-recife-pyspark.*pipeline, an API and an agent.$/)
  assert.ok(budget.evidenceIds.includes('pyspark-readme'))
  assert.equal(portfolioContent.evidence.find(item => item.id === 'pyspark-readme').publicUrl, 'https://github.com/Daviramos7/analise-despesas-recife-pyspark')
  assert.equal(budget.results.length, 3)
})
