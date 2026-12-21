import type { Evidence, Locale, Localized, PortfolioContent, Project } from '../contracts/index.ts'
import { applyAuditEvidence } from './auditEvidence.ts'

export const cvUrlFor = (profile: PortfolioContent['profile'], locale: Locale): string | null =>
  profile.cvUrls?.[locale] ?? profile.cvUrl

export const technologyLabel = (technology: string, locale: Locale): string =>
  technology === 'Sensores' ? (locale === 'pt' ? 'Sensores' : 'Sensors') : technology

const text = (pt: string, en: string): Localized => ({ pt, en })
const github = 'https://github.com/Daviramos7'
const checkedAt = '2026-10-08'
const evidence = (id: string, label: Localized, publicUrl: string | null, revision: string | null): Evidence =>
  ({ id, label, publicUrl, revision, checkedAt })
const project = (entry: Pick<Project, 'id' | 'title' | 'summary' | 'technologies'> & Partial<Project>): Project => ({
  subtitle: null,
  highlights: [],
  problem: null,
  contribution: null,
  decisions: [],
  results: [],
  contentStatus: 'reviewed',
  productStatus: null,
  limitations: [],
  notice: null,
  recruiterBrief: [],
  evidenceIds: ['portfolio-v1'],
  mediaIds: [],
  metricIds: [],
  repositoryUrl: null,
  demoUrl: null,
  relatedZones: ['garage'],
  ...entry,
})

const baselineContent: PortfolioContent = {
  schemaVersion: 1,
  profile: {
    name: 'Davi Ramos Ferreira',
    summary: text(
      'Estudante de Ciência da Computação com foco em Engenharia de Dados e Desenvolvimento Full Stack. Interesse em pipelines, automação e transformação de dados em informações úteis.',
      'Computer Science student focused on Data Engineering and Full Stack Development. Interested in pipelines, automation, and turning data into useful information.',
    ),
    location: text('Recife, Pernambuco, Brasil', 'Recife, Pernambuco, Brazil'),
    // Owner confirmation, 2026-10-10; academic documentary verification pending.
    education: [text('Ciência da Computação — UNINASSAU, 6º período. Conclusão prevista: dezembro de 2027.', 'Computer Science — UNINASSAU, 6th semester. Expected graduation: December 2027.')],
    interests: [text('Engenharia de dados, automação e desenvolvimento de aplicações.', 'Data engineering, automation, and application development.')],
    // Public CV PDFs (PT/EN, 2026-11-22). Private draft is never published.
    cvUrl: '/cv/Davi-Ramos-Ferreira-public-2026.pdf',
    cvUrls: text('/cv/Davi-Ramos-Ferreira-public-2026.pdf', '/cv/Davi-Ramos-Ferreira-public-2026-en.pdf'),
    contactLinks: [
      { id: 'github', label: text('GitHub', 'GitHub'), url: github },
      { id: 'linkedin', label: text('LinkedIn', 'LinkedIn'), url: 'https://www.linkedin.com/in/daviramosferreira' },
      { id: 'email', label: text('E-mail', 'Email'), url: 'mailto:daviramoswork@gmail.com' },
      { id: 'instagram', label: text('Dados com Davi', 'Dados com Davi'), url: 'https://www.instagram.com/dadoscomdavi/' },
    ],
  },
  zones: [
    { id: 'garage', label: text('Garagem / Projetos', 'Garage / Projects'), summary: text('Projetos apresentados como programas de engenharia.', 'Projects presented as engineering programs.') },
    { id: 'telemetry', label: text('Telemetria', 'Telemetry'), summary: text('Resultados documentados com origem e contexto.', 'Documented results with sources and context.') },
    { id: 'pit-wall', label: text('Pit Wall / Experiência', 'Pit Wall / Experience'), summary: text('Experiência profissional e formação.', 'Professional experience and education.') },
    { id: 'driver-profile', label: text('Perfil do Piloto', 'Driver Profile'), summary: text('Davi, Recife e Driver Performance com Atleta Híbrido.', 'Davi, Recife, and Driver Performance with Atleta Híbrido.') },
    { id: 'strategy-room', label: text('Sala de Estratégia', 'Strategy Room'), summary: text('Decisões técnicas, evidências e contato.', 'Technical decisions, evidence, and contact.') },
  ],
  projects: [
    // Featured: first in the catalogue and in Recruiter Mode. Title, summary, problem, solution and results are the
    // owner's dossier text verbatim (PT/EN); the figures were measured by the owner and must not be rounded.
    project({
      id: 'recife-public-budget',
      title: text('Orçamento Público do Recife: dados prontos para agentes de IA', 'Recife Public Budget: data ready for AI agents'),
      summary: text(
        'Pipeline, API e agente de IA que respondem sobre o orçamento do Recife sem inventar números.',
        'Pipeline, API and AI agent answering questions on Recife\'s budget without making up numbers.',
      ),
      problem: text(
        'Os dados de orçamento são públicos, mas responder "quanto foi arrecadado de IPTU?" exige baixar CSVs de 86 MB e entender a classificação orçamentária. Um LLM sozinho inventa esses números.',
        'Budget data is public, but answering "how much property tax was collected?" means downloading 86 MB CSVs and understanding the budget classification. An LLM alone makes these numbers up.',
      ),
      decisions: [text(
        'PySpark e dbt transformam 132 mil registros num modelo dimensional com 86 testes de dados. Uma API FastAPI expõe 13 endpoints, e um agente com tool calling responde em português. Um verificador fora do LLM confere se cada número citado veio da API. RAG sobre a Lei Orçamentária de 2023 (644 páginas, 1.326 trechos) com LlamaIndex e pgvector: a busca híbrida (vetor + texto) levou o acerto na 1ª posição de 4/10 para 9/10. Um LLM-as-a-Judge de outro fornecedor foi calibrado contra rótulos humanos cegos (kappa de Cohen 1,00 em correção e completude), e a calibração revelou uma ambiguidade na rubrica.',
        'PySpark and dbt turn 132k records into a dimensional model with 86 data tests. A FastAPI service exposes 13 endpoints, and a tool-calling agent answers in Portuguese. A checker outside the LLM verifies that every number cited came from the API. RAG over the 2023 Budget Law (644 pages, 1,326 chunks) with LlamaIndex and pgvector: hybrid search (vector + full-text) raised the top-1 hit rate from 4/10 to 9/10. An LLM-as-a-Judge from a different provider was calibrated against blind human labels (Cohen\'s kappa 1.00 on correctness and completeness), and the calibration exposed an ambiguity in the rubric.',
      ), text(
        'Começou como um notebook PySpark de auditoria das despesas de 2023 (repositório analise-despesas-recife-pyspark) e evoluiu para pipeline, API e agente.',
        'It started as a PySpark notebook auditing 2023 spending (repository analise-despesas-recife-pyspark) and evolved into a pipeline, an API and an agent.',
      )],
      results: [
        text('97,1% de acerto com Gemini e 100% com um modelo local de 7B, em 35 perguntas com gabarito em SQL, sem nenhum número inventado', '97.1% accuracy with Gemini and 100% with a local 7B model, on 35 questions with SQL ground truth and zero made-up numbers'),
        text('Evals que pegaram um bug na API e uma regressão de 90% para 76,7%, ambos corrigidos e documentados', 'Evals that caught an API bug and a regression from 90% to 76.7%, both fixed and documented'),
        text('Online em planos gratuitos, com usuário de banco de privilégio mínimo; uma consulta que estourava o limite de 2 min em produção passou a rodar em 2,7 s', 'Deployed on free tiers with a least-privilege database user; a query that hit the 2-minute timeout in production now runs in 2.7 s'),
      ],
      technologies: ['Python', 'PySpark', 'dbt', 'PostgreSQL', 'FastAPI', 'LLM tool calling', 'RAG', 'pgvector', 'Streamlit', 'Docker', 'GitHub Actions', 'Supabase'],
      productStatus: text('Online em planos gratuitos', 'Deployed on free tiers'),
      repositoryUrl: `${github}/orcamento-publico-recife`,
      demoUrl: 'https://orcamento-recife.streamlit.app',
      evidenceIds: ['recife-budget-dossier', 'pyspark-readme'],
      relatedZones: ['garage', 'strategy-room'],
      // The dossier's indicator table qualifies both accuracy figures as single runs; keep that caveat visible.
      limitations: [text(
        'Números atuais de 1 rodada por modelo na versão final da API: Gemini 3.5 Flash-Lite 97,1% e qwen2.5:7b 100% (97,1% sem o guardrail). Os 35 casos foram escritos por mim e várias correções vieram depois de ver o erro, então não é uma medida de confiabilidade geral. Evals com 3 repetições ainda não rodados.',
        'Current figures come from 1 run per model on the final API: Gemini 3.5 Flash-Lite 97.1% and qwen2.5:7b 100% (97.1% without the guardrail). I wrote the 35 cases and several fixes came after seeing failures, so this is not a general reliability measure. Evals with 3 repetitions have not been run yet.',
      )],
    }),
    // Second highlight. Text comes only from the public README (PT; EN is a faithful translation), read from the
    // local clone at 702a505. The README publishes no figures, so the card states none.
    project({
      id: 'mushmc-bedwars-etl',
      title: text('MushMC BedWars ETL', 'MushMC BedWars ETL'),
      summary: text(
        'ETL que transforma logs de partidas de BedWars em tabelas, CSV e gráficos automáticos.',
        'ETL turning raw BedWars match logs into analytical tables, CSV and automatic charts.',
      ),
      problem: text(
        'Os logs das partidas são texto não estruturado em Windows-1252, e um mesmo arquivo pode acumular várias partidas. Compras, kills, mortes e camas destruídas precisam ser extraídas e separadas por partida antes de qualquer análise.',
        'Match logs are unstructured Windows-1252 text, and a single file can hold several matches. Purchases, kills, deaths and destroyed beds have to be extracted and split by match before any analysis.',
      ),
      decisions: [text(
        'Normalização de Windows-1252 para UTF-8 em Python antes da ingestão no Spark, evitando caracteres corrompidos; expressões regulares classificam mensagens de economia, PvP, objetivos e sistema.',
        'Windows-1252 to UTF-8 normalization in Python before Spark ingestion, avoiding corrupted characters; regular expressions classify economy, PvP, objective and system messages.',
      ), text(
        'Window Functions com soma cumulativa criam o match_id que separa as partidas de um mesmo arquivo; as agregações analíticas rodam em PySpark.',
        'Window Functions with a cumulative sum create the match_id that splits the matches in one file; analytical aggregations run in PySpark.',
      ), text(
        'A exportação final é feita com Pandas depois do processamento no Spark, para contornar no Windows as limitações do Hadoop e do winutils.exe; gráficos PNG com Matplotlib e Seaborn.',
        'The final export uses Pandas after Spark processing, to work around Hadoop and winutils.exe limitations on Windows; PNG charts with Matplotlib and Seaborn.',
      )],
      technologies: ['Python', 'PySpark', 'Spark SQL', 'Pandas', 'Regex', 'Matplotlib', 'Seaborn'],
      productStatus: text('Pipeline local, executado por linha de comando', 'Local pipeline, run from the command line'),
      repositoryUrl: `${github}/Mushmc-bedwars-etl`,
      evidenceIds: ['mushmc-readme'],
      relatedZones: ['garage', 'strategy-room'],
      limitations: [text(
        'Processa um arquivo latest.log por execução, com o jogador principal definido numa constante do código. Logs podem conter nomes de jogadores, então arquivos novos precisam de revisão antes de publicar. O README não publica métricas de desempenho.',
        'It processes one latest.log file per run, with the main player set in a code constant. Logs can contain player names, so new files need review before publishing. The README publishes no performance metrics.',
      )],
    }),
    project({
      id: 'municipal-revenue-platform',
      title: text('Plataforma de Análise de Receitas Municipais', 'Municipal Revenue Analytics Platform'),
      summary: text(
        'Estudo de caso de uma plataforma de ingestão e análise de receitas municipais, com dashboards.',
        'Case study of a municipal revenue ingestion and analytics platform, with dashboards.',
      ),
      technologies: ['Angular', 'FastAPI', 'Python', 'Pandas', 'ETL'],
      relatedZones: ['garage', 'pit-wall', 'strategy-room'],
      limitations: [text('Código, bases e ambiente interno não são públicos. O material da V1 identifica um protótipo Figma sanitizado.', 'Code, datasets, and the internal environment are not public. V1 materials identify a sanitized Figma prototype.')],
    }),
    project({
      id: 'atleta-hibrido',
      title: text('Atleta Híbrido', 'Atleta Híbrido'),
      summary: text('App que reúne treino, alimentação, hidratação e recuperação, com registros manuais e importados.', 'App bringing training, nutrition, hydration and recovery together, from manual and imported records.'),
      technologies: ['React', 'TypeScript', 'Supabase', 'PostgreSQL', 'Kotlin', 'Android Bridge', 'Health Connect'],
      repositoryUrl: `${github}/AtletaHib`,
      demoUrl: 'https://atleta-hib.vercel.app',
      evidenceIds: ['atleta-readme', 'atleta-bridge'],
      relatedZones: ['garage', 'driver-profile', 'strategy-room'],
      decisions: [text('Preservar a origem dos registros manuais e wearable e distinguir dados ausentes.', 'Preserve manual and wearable record provenance and distinguish missing data.')],
      limitations: [text('Sincronização depende de permissões e fontes Android; não há promessa de fila offline ou sincronização automática. Dados pessoais de saúde não integram este portfólio.', 'Synchronization depends on Android permissions and sources; no offline queue or automatic synchronization is promised. Personal health data is not included in this portfolio.')],
    }),
    project({
      id: 'brasilscore',
      title: text('BrasilScore', 'BrasilScore'),
      summary: text('App acadêmico em grupo pra consultar clubes e a classificação da Série A.', 'Group academic app to browse clubs and the Brazilian Série A table.'),
      technologies: ['HTML', 'CSS', 'JavaScript', 'Vite', 'Node.js', 'Express', 'API REST'],
      repositoryUrl: `${github}/BrasilScore`,
      evidenceIds: ['brasilscore-readme'],
      decisions: [text('Proxy Node/Express mantém a chave da API externa no backend e normaliza respostas.', 'A Node/Express proxy keeps the external API key on the backend and normalizes responses.')],
      relatedZones: ['garage', 'strategy-room'],
      limitations: [text('Contas e favoritos são demonstrativos em localStorage, sem autenticação de produção. A contribuição individual de cada integrante precisa ser confirmada.', 'Accounts and favorites are localStorage demonstrations, not production authentication. Each team member’s individual contribution needs confirmation.')],
    }),
    project({
      id: 'horta-inteligente',
      title: text('Horta Inteligente', 'Smart Garden'),
      summary: text('Irrigação automática com ESP32: sensores decidem a rega, com painéis local e online via MQTT.', 'Automatic ESP32 irrigation: sensors decide when to water, with local and online MQTT dashboards.'),
      problem: text(
        'Protótipo que rega sozinho um vaso de cacto: o ESP32 lê a umidade do solo, a temperatura e a umidade do ar e aciona uma minibomba por relé. A rega funciona sem internet, e um painel online via MQTT mostra os dados e permite regar à distância.',
        'A prototype that waters a potted cactus on its own. An ESP32 reads soil moisture, air temperature and humidity, then drives a mini pump through a relay. Watering works offline, and an online MQTT panel shows live data and allows remote watering.',
      ),
      technologies: ['ESP32', 'MQTT', 'Sensores'],
      repositoryUrl: `${github}/horta-inteligente-esp32`,
      evidenceIds: ['horta-user-brief'],
    }),
    // v2.0.0 updated per owner's pass of 2026-12-14; figures and technical stories from public README (main at 077b449). Daily runs confirmed.
    project({
      id: 'stock-data-pipeline',
      title: text('Stock Data Pipeline', 'Stock Data Pipeline'),
      subtitle: text('Pipeline diário de cotações B3/EUA', 'Daily B3/US market data pipeline'),
      summary: text(
        'Do dado bruto ao dashboard: camadas bronze/silver/gold, dbt, orquestração diária e alertas automáticos, a custo zero.',
        'From raw data to dashboard: bronze/silver/gold layers, dbt, daily orchestration and automated alerts, at zero cost.',
      ),
      highlights: [
        text(
          'Pregão incompleto detectado e reexecutado',
          'Incomplete trading days detected and re-run',
        ),
        text(
          'Data do fechamento sempre visível',
          'Close date always shown',
        ),
        text('Alertas via GitHub Issues', 'Alerts as GitHub Issues'),
      ],
      problem: text(
        'O projeto era um dashboard Streamlit que baixava as cotações do Yahoo Finance toda vez que alguém abria a página, sem histórico guardado, sem testes e sem forma de saber se o dado estava certo. A descrição dizia "em tempo real", e não era.',
        'The project was a Streamlit dashboard that fetched Yahoo Finance quotes every time someone opened the page, with no stored history, no tests and no way to tell whether the data was right. The description said "real time", and it was not.',
      ),
      decisions: [text(
        'Uma chamada em lote ao yfinance por dia, com retry e backoff. O bronze guarda o dado bruto; o silver valida e depois deduplica por ativo e data, e uma versão inválida nunca substitui uma válida; o gold é modelado em dbt com DuckDB (fato diário, dimensão de ativos e calendário de pregões B3/NYSE).',
        'One batched yfinance call per day, with retry and backoff. Bronze keeps the raw data; silver validates first, then deduplicates by ticker and date, and an invalid version never replaces a valid one; gold is modeled in dbt on DuckDB (daily fact, asset dimension and a B3/NYSE trading calendar).',
      ), text(
        'GitHub Actions agendado de segunda a sábado em vez de Airflow, porque 1 execução por dia não justifica um servidor ligado; o estado fica numa Release do GitHub e só é publicado se tudo passar. Parquet com DuckDB em vez de Delta ou Iceberg, porque são 30 mil linhas.',
        'GitHub Actions scheduled Monday to Saturday instead of Airflow, because one run a day does not justify an always-on server; state lives in a GitHub Release and is only published if everything passes. Parquet with DuckDB instead of Delta or Iceberg, because the data is 30k rows.',
      ), text(
        'Testes de freshness, pregão faltando, dia sem pregão e salto de preço; falha ou aviso viram Issue no GitHub, que fecha sozinha quando o problema some. O app lê o gold com cache e, se o gold falhar, volta para a fonte original e avisa.',
        'Tests for freshness, missing trading days, rows on non-trading days and price jumps; a failure or warning opens a GitHub Issue, which closes itself once the problem is gone. The app reads gold through a cache and, if gold is unavailable, falls back to the original source and says so.',
      )],
      results: [
        text(
          '10 ativos · 29.800 linhas no gold desde 2015 · 9,15 s por execução (run de 12/12/2026) · dbt 44 PASS / 1 WARN / 0 ERROR · 202 testes (14/12/2026)',
          '10 tickers · 29,800 gold rows since 2015 · 9.15 s per run (run of 2026-12-12) · dbt 44 PASS / 1 WARN / 0 ERROR · 202 tests (2026-12-14)',
        ),
        text('Os testes acharam erros na própria fonte: 54 linhas em feriados e um pregão de 2020 faltando, registrados como exceções com motivo; um ensaio mostrou que o bronze podia sobrescrever 11 anos de histórico, e isso virou merge, com teste', 'The tests caught defects in the source itself: 54 rows on holidays and a missing 2020 trading day, recorded as exceptions with reasons; a dry run showed bronze could overwrite 11 years of history, and it became a merge, with a test'),
        text(
          'A Issue #8 apontou saltos de preço: 6 confirmados com fonte como eventos reais (entre eles a NVDA em 23/11/2026) e 3 sem fonte (MGLU3, 2015–2016)',
          'Issue #8 flagged price jumps: 6 confirmed with sources as real events (including NVDA on 2026-11-23) and 3 without a source (MGLU3, 2015–2016)',
        ),
        text(
          'Em 08/12 e 12/12 o run saiu ok sem os 6 tickers da B3; agora o pipeline confere cada ticker contra o calendário de pregão, abre alerta e reexecuta no mesmo dia sem descartar o que chegou',
          'On 2026-12-08 and 2026-12-12 the run exited ok without the 6 B3 tickers; the pipeline now checks each ticker against the trading calendar, opens an alert and re-runs the same day without discarding what arrived',
        ),
      ],
      technologies: ['Python', 'yfinance', 'dbt', 'DuckDB', 'GitHub Actions', 'Streamlit'],
      productStatus: text('Orquestração diária agendada no GitHub Actions', 'Scheduled daily orchestration on GitHub Actions'),
      repositoryUrl: `${github}/stock_data_pipeline`,
      // URL given by Davi on 22/11; checked: serves dashboard.py from the v2 repo (page title "Dashboard Pro - Análise Técnica").
      demoUrl: 'https://stockdatapipeline.streamlit.app/',
      evidenceIds: ['stock-v2-readme'],
      relatedZones: ['garage', 'strategy-room'],
      limitations: [text(
        'Próximo passo: particionar o gold por ativo, para o primeiro acesso ficar mais rápido.',
        'Next step: partition gold by ticker so the first load is faster.',
      )],
      notice: text('Projeto educacional. Não é recomendação de investimento.', 'Educational project. Not investment advice.'),
      recruiterBrief: [
        text('Stock Data Pipeline — pipeline diário de cotações B3/EUA em Python, dbt e DuckDB, orquestrado no GitHub Actions a custo zero.', 'Stock Data Pipeline — a daily B3/US market data pipeline in Python, dbt and DuckDB, orchestrated on GitHub Actions at zero cost.'),
        text('Prova: orquestração, carga incremental e idempotente, histórico em camadas, testes de qualidade com alerta e CI.', 'Shows: orchestration, incremental and idempotent loads, layered history, data quality tests with alerts, and CI.'),
        text('Destaque: detecta pregão incompleto por ticker contra o calendário da bolsa e reexecuta no mesmo dia; o primeiro alerta real (Issue #8) foi triado com fonte.', 'Highlight: detects incomplete trading days per ticker against the exchange calendar and re-runs the same day; the first real alert (Issue #8) was triaged with sources.'),
      ],
    }),
    project({
      id: 'spfc-analysis',
      title: text('Análise de Dados — SPFC', 'Data Analysis — SPFC'),
      summary: text('Automação que coleta estatísticas públicas do SPFC e gera análises por 90 minutos, CSV e gráficos.', 'Automation collecting public SPFC stats into per-90 analysis, CSV and charts.'),
      technologies: ['Python', 'Selenium', 'Pandas', 'Matplotlib'],
      repositoryUrl: `${github}/Projeto-SPFC`,
    }),
  ],
  experiences: [{
    id: 'sefaz-jaboatao',
    organization: text('Secretaria Municipal da Fazenda de Jaboatão dos Guararapes', 'Municipal Finance Department of Jaboatão dos Guararapes'),
    role: text('Estágio em Engenharia de Dados e Desenvolvimento de Sistemas', 'Data Engineering and Systems Development internship'),
    // Owner's public CV (PT/EN, 20/12/2026): the experience itself is public; internal data, code and screens are not.
    start: '2026-02',
    end: null,
    isCurrent: true,
    summary: text(
      'Único desenvolvedor do painel de inteligência da Secretaria, construído a partir do SIFMAR (sistema legado). Tratamento e validação de dados com Python, Pandas e SQL, incluindo a extração de ~770 relatórios em PDF; 275 testes automatizados.',
      'Sole developer of the department\'s intelligence dashboard, built on SIFMAR (a legacy system). Data cleaning and validation with Python, Pandas and SQL, including extraction from ~770 PDF reports; 275 automated tests.',
    ),
    evidenceIds: ['portfolio-v1'],
  }],
  metrics: [],
  media: [],
  evidence: [
    evidence('portfolio-v1', text('Conteúdo público do portfólio V1', 'Public V1 portfolio content'), `${github}/portfolio/blob/main/README.md`, null),
    evidence('pyspark-readme', text('Repositório de origem — notebook PySpark das despesas de 2023', 'Origin repository — PySpark notebook on 2023 spending'), `${github}/analise-despesas-recife-pyspark`, '27f0c93'),
    evidence('atleta-readme', text('README e código — Atleta Híbrido', 'README and code — Atleta Híbrido'), `${github}/AtletaHib/blob/main/README.md`, null),
    evidence('atleta-bridge', text('README — Android Bridge', 'README — Android Bridge'), `${github}/AtletaHib/blob/main/android_bridge/README.md`, null),
    evidence('brasilscore-readme', text('README e código — BrasilScore', 'README and code — BrasilScore'), `${github}/BrasilScore/blob/aadc1e9/README.md`, 'aadc1e9'),
    // Figures and technical stories from the public README (main at 077b449), checked on 2026-12-14.
    { ...evidence('stock-v2-readme', text('README — Stock Data Pipeline v2', 'README — Stock Data Pipeline v2'), `${github}/stock_data_pipeline/blob/main/README.md`, '077b449'), checkedAt: '2026-12-14' },
    { ...evidence('mushmc-readme', text('README — MushMC BedWars ETL', 'README — MushMC BedWars ETL'), `${github}/Mushmc-bedwars-etl/blob/main/README.md`, '702a505'), checkedAt: '2026-11-22' },
    // Owner-measured figures from the project dossier (kept outside Git); the repository is the public reference.
    { ...evidence('recife-budget-dossier', text('Dossiê do autor e repositório — Orçamento Público do Recife', 'Author dossier and repository — Recife Public Budget'), `${github}/orcamento-publico-recife`, null), checkedAt: '2026-11-11' },
    { ...evidence('horta-user-brief', text('Código, esquema de ligação e painéis no repositório público (README com lógica de rega, tópicos MQTT e limitações).', 'Firmware, wiring and dashboards in the public repository (README covers watering logic, MQTT topics and limitations).'), `${github}/horta-inteligente-esp32/blob/main/README.md`, null), checkedAt: '2026-12-12' },
  ],
}

export const portfolioContent = applyAuditEvidence(baselineContent)
