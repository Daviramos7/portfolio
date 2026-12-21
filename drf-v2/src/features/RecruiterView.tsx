import type { PortfolioShellProps, Project, ZoneId } from '../contracts/index.ts'
import { cvUrlFor, technologyLabel } from '../content/portfolio.ts'
import { EvidenceList, RecruiterBrief } from '../components/drf/ContentBlocks.tsx'
import { uiLabels } from './uiLabels.ts'
import { lazy, Suspense } from 'react'
import { ArrowUpRight, ChevronDown, Download, Globe, Mail } from 'lucide-react'

const LocalCvReview = import.meta.env.DEV ? lazy(() => import('./LocalCvReview.tsx')) : null

const FEATURED_COUNT = 3
const CARD_TAG_LIMIT = 4

const DATA_TECHS = new Set([
  'Python', 'PySpark', 'Spark SQL', 'dbt', 'Pandas', 'DuckDB', 'Parquet',
  'ETL', 'PostgreSQL', 'Matplotlib', 'Seaborn', 'LLM tool calling',
])
const BACKEND_TECHS = new Set([
  'FastAPI', 'Node.js', 'Express', 'API REST', 'Supabase',
  'Kotlin', 'Android Bridge', 'Health Connect', 'MQTT',
])
const FRONTEND_TECHS = new Set([
  'React', 'TypeScript', 'Angular', 'HTML', 'CSS', 'JavaScript', 'Streamlit',
])

type StackGroupId = 'data' | 'backend' | 'frontend' | 'tools'

function groupProjectTechnologies(projects: readonly Project[], labels: Record<StackGroupId, string>) {
  const seen = new Set<string>()
  const buckets: Record<StackGroupId, string[]> = { data: [], backend: [], frontend: [], tools: [] }
  for (const project of projects) {
    for (const tech of project.technologies) {
      if (seen.has(tech)) continue
      seen.add(tech)
      if (DATA_TECHS.has(tech)) buckets.data.push(tech)
      else if (BACKEND_TECHS.has(tech)) buckets.backend.push(tech)
      else if (FRONTEND_TECHS.has(tech)) buckets.frontend.push(tech)
      else buckets.tools.push(tech)
    }
  }
  return (['data', 'backend', 'frontend', 'tools'] as const)
    .map(id => ({ id, label: labels[id], items: buckets[id] }))
    .filter(group => group.items.length > 0)
}

type Props = PortfolioShellProps & {
  showAllProjects: boolean
  onToggleAllProjects: () => void
}

// Traditional reading remains separate from the spatial experience.
export function RecruiterView({ content, state, actions, showAllProjects, onToggleAllProjects }: Props) {
  const t = uiLabels(state.locale)
  const cvUrl = cvUrlFor(content.profile, state.locale)
  const reviewEnabled = import.meta.env.DEV && new URLSearchParams(window.location.search).get('cv-review') === '1'

  const sections: { id: ZoneId; label: string }[] = [
    { id: 'driver-profile', label: t.recruiterOverview },
    { id: 'pit-wall', label: t.recruiterExperience },
    { id: 'garage', label: t.recruiterProjects },
    { id: 'telemetry', label: t.recruiterStack },
    { id: 'strategy-room', label: t.recruiterContact },
  ]

  const visibleProjects = showAllProjects ? content.projects : content.projects.slice(0, FEATURED_COUNT)
  const stackGroups = groupProjectTechnologies(content.projects, {
    data: t.stackData,
    backend: t.stackBackend,
    frontend: t.stackFrontend,
    tools: t.stackTools,
  })

  return <>
    <a className="drf-skip" href="#drf-content" onClick={event => {
      event.preventDefault()
      const target = document.getElementById('drf-content')
      target?.focus({ preventScroll: true })
      target?.scrollIntoView({ block: 'start' })
    }}>{t.skip}</a>
    <header className="drf-header">
      <div className="drf-brand"><span className="drf-monogram">DRF</span></div>
      <div className="drf-preferences">
        <nav className="drf-recruiter-nav" aria-label={t.navigation}>
          <select aria-label={t.navigation} value={state.target.zoneId} onChange={event => {
            const zone = sections.find(item => item.id === event.target.value)
            if (zone) actions.navigate({ zoneId: zone.id, projectId: null })
          }}>{sections.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select>
        </nav>
        <div role="group" aria-label={t.locale} className="drf-segment">
          <Globe size={15} aria-hidden="true" className="drf-locale-icon" />
          <button type="button" lang="pt" aria-pressed={state.locale === 'pt'} onClick={() => actions.setLocale('pt')} aria-label="Português">PT</button>
          <span className="drf-locale-sep" aria-hidden="true">/</span>
          <button type="button" lang="en" aria-pressed={state.locale === 'en'} onClick={() => actions.setLocale('en')} aria-label="English">EN</button>
        </div>
        <button id="drf-return-garage" type="button" className="drf-button" onClick={() => actions.setMode('immersive')}>{t.returnGarage} ↗</button>
        {reviewEnabled && <button type="button" className="drf-button" onClick={() => {
          const review = document.getElementById('drf-cv-review')
          review?.focus({ preventScroll: true })
          review?.scrollIntoView({ block: 'start' })
        }}>{t.reviewCv}</button>}
      </div>
    </header>
    {reviewEnabled && LocalCvReview && <Suspense fallback={<p>{t.loadingDraft}</p>}><LocalCvReview locale={state.locale} /></Suspense>}
    <main id="drf-content" tabIndex={-1} className="drf-recruiter-page">
      <section id="drf-zone-driver-profile" tabIndex={-1} className="drf-intro drf-recruiter-hero" aria-labelledby="drf-recruiter-title">
        <h1 id="drf-recruiter-title" tabIndex={-1}>{content.profile.name}</h1>
        <p className="drf-recruiter-headline">{t.recruiterHeadline}</p>
        <p className="drf-lead">{content.profile.summary[state.locale]}</p>
        <div className="drf-recruiter-actions drf-public-cv">
          {cvUrl && <a className="drf-button" href={cvUrl} download><Download size={16} aria-hidden="true" />{t.downloadCv}</a>}
          {content.profile.contactLinks.map(link => {
            const external = !link.url.startsWith('mailto:')
            return (
              <a
                key={link.id}
                className="drf-button"
                href={link.url}
                {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
              >
                {external ? <>{link.label[state.locale]}<ArrowUpRight size={15} aria-hidden="true" /></> : <><Mail size={15} aria-hidden="true" />{link.label[state.locale]}</>}
              </a>
            )
          })}
        </div>
      </section>

      <section className="drf-recruiter-section" aria-labelledby="drf-zone-pit-wall">
        <h2 id="drf-zone-pit-wall" tabIndex={-1}>{t.recruiterExperience}</h2>
        <div className="drf-recruiter-experience">
          {content.experiences.map(experience => (
            <article key={experience.id} className="drf-recruiter-exp-card">
              <p className="drf-recruiter-exp-head">
                <strong>{experience.role[state.locale]}</strong>
                <span aria-hidden="true"> · </span>
                <span>{experience.organization[state.locale]}</span>
              </p>
              <p className="drf-recruiter-exp-summary">{experience.summary[state.locale]}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="drf-recruiter-section" aria-labelledby="drf-zone-garage">
        <h2 id="drf-zone-garage" tabIndex={-1}>{t.recruiterProjects}</h2>
        <div className="drf-recruiter-projects">
          {visibleProjects.map(project => (
            <article key={project.id} className="drf-project-card drf-recruiter-card" data-project-id={project.id}>
              <h3 id={`drf-project-${project.id}`} tabIndex={-1}>{project.title[state.locale]}</h3>
              <p className="drf-recruiter-card-summary">{project.summary[state.locale]}</p>
              {project.technologies.length > 0 && (
                <ul className="drf-chips" aria-label={t.stack}>
                  {project.technologies.slice(0, CARD_TAG_LIMIT).map(tech => <li key={tech}>{technologyLabel(tech, state.locale)}</li>)}
                </ul>
              )}
              <div className="drf-recruiter-card-footer">
                {(project.repositoryUrl || project.demoUrl) && (
                  <div className="drf-recruiter-card-links">
                    {project.repositoryUrl && <a href={project.repositoryUrl} target="_blank" rel="noopener noreferrer">{t.repository}<ArrowUpRight size={14} aria-hidden="true" /></a>}
                    {project.demoUrl && <a href={project.demoUrl} target="_blank" rel="noopener noreferrer">{t.demoShort}<ArrowUpRight size={14} aria-hidden="true" /></a>}
                  </div>
                )}
                <details className="drf-recruiter-details">
                  <summary className="drf-recruiter-details-toggle">
                    <span>{t.viewDetails}</span>
                    <ChevronDown size={15} aria-hidden="true" className="drf-recruiter-details-icon" />
                  </summary>
                  <div className="drf-recruiter-details-body">
                    {project.recruiterBrief.length > 0 && <RecruiterBrief project={project} locale={state.locale} />}
                    {project.technologies.length > CARD_TAG_LIMIT && (
                      <div>
                        <h4>{t.stack}</h4>
                        <ul className="drf-chips">{project.technologies.map(tech => <li key={tech}>{technologyLabel(tech, state.locale)}</li>)}</ul>
                      </div>
                    )}
                    {project.recruiterBrief.length === 0 && (project.problem || project.contribution || project.productStatus) && (
                      <dl className="drf-facts">
                        {project.problem && <div><dt>{t.problem}</dt><dd>{project.problem[state.locale]}</dd></div>}
                        {project.contribution && <div><dt>{t.contribution}</dt><dd>{project.contribution[state.locale]}</dd></div>}
                        {project.productStatus && <div><dt>{t.productStatus}</dt><dd>{project.productStatus[state.locale]}</dd></div>}
                      </dl>
                    )}
                    {project.results.length > 0 && <div><h4>{t.results}</h4><ul className="drf-text-list">{project.results.map((item, i) => <li key={i}>{item[state.locale]}</li>)}</ul></div>}
                    {project.decisions.length > 0 && <div><h4>{t.decisions}</h4><ul className="drf-text-list">{project.decisions.map((item, i) => <li key={i}>{item[state.locale]}</li>)}</ul></div>}
                    {project.limitations.length > 0 && <div className="drf-callout"><h4>{t.limitations}</h4><ul className="drf-text-list">{project.limitations.map((item, i) => <li key={i}>{item[state.locale]}</li>)}</ul></div>}
                    {project.notice && project.recruiterBrief.length === 0 && <p className="drf-muted"><small>{project.notice[state.locale]}</small></p>}
                    {project.demoUrl && project.recruiterBrief.length === 0 && <p className="drf-muted"><small>{t.demoNotice}</small></p>}
                    {project.evidenceIds.length > 0 && <div><h4>{t.sources}</h4><EvidenceList content={content} locale={state.locale} ids={project.evidenceIds} /></div>}
                  </div>
                </details>
              </div>
            </article>
          ))}
        </div>
        {content.projects.length > FEATURED_COUNT && (
          <div className="drf-recruiter-more">
            <button
              id="drf-show-all-projects"
              type="button"
              className="drf-button"
              aria-expanded={showAllProjects}
              onClick={onToggleAllProjects}
            >
              {showAllProjects ? t.showFeaturedProjects : `${t.showAllProjects} (${content.projects.length})`}
            </button>
          </div>
        )}
      </section>

      <section className="drf-recruiter-section" aria-labelledby="drf-zone-telemetry">
        <h2 id="drf-zone-telemetry" tabIndex={-1}>{t.recruiterStack}</h2>
        <div className="drf-recruiter-stack-grid">
          {stackGroups.map(group => (
            <div key={group.id} className="drf-recruiter-stack-group">
              <h3>{group.label}</h3>
              <ul className="drf-chips">
                {group.items.map(tech => <li key={tech}>{technologyLabel(tech, state.locale)}</li>)}
              </ul>
            </div>
          ))}
        </div>
      </section>
    </main>
    <footer className="drf-footer">
      <div id="drf-zone-strategy-room" tabIndex={-1} className="drf-links">
        <span>{content.profile.name}</span>
        {content.profile.contactLinks.map(link => {
          const external = !link.url.startsWith('mailto:')
          return (
            <a key={link.id} href={link.url} {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>
              {link.label[state.locale]}{external ? ' ↗' : ''}
            </a>
          )
        })}
      </div>
      <p className="drf-footer-credits">{t.credits3d} {t.disclaimer}</p>
    </footer>
  </>
}
