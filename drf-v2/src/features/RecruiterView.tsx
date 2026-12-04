import type { PortfolioShellProps, Project } from '../contracts/index.ts'
import { cvUrlFor } from '../content/portfolio.ts'
import { ZoneContent } from './ZoneContent.tsx'
import { uiLabels } from './uiLabels.ts'
import { lazy, Suspense } from 'react'
import { Download, Globe } from 'lucide-react'

const LocalCvReview = import.meta.env.DEV ? lazy(() => import('./LocalCvReview.tsx')) : null

type Props = PortfolioShellProps & {
  onProject: (project: Project, trigger: HTMLButtonElement) => void
}

// Traditional reading remains separate from the spatial experience.
export function RecruiterView({ content, state, actions, onProject }: Props) {
  const t = uiLabels(state.locale)
  const cvUrl = cvUrlFor(content.profile, state.locale)
  const reviewEnabled = import.meta.env.DEV && new URLSearchParams(window.location.search).get('cv-review') === '1'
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
            const zone = content.zones.find(item => item.id === event.target.value)
            if (zone) actions.navigate({ zoneId: zone.id, projectId: null })
          }}>{content.zones.map(item => <option key={item.id} value={item.id}>{item.label[state.locale]}</option>)}</select>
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
    <div className="drf-intro"><div><p className="drf-code">{content.profile.location[state.locale]}</p><h1 id="drf-recruiter-title" tabIndex={-1}>{content.profile.name}</h1><p className="drf-lead">{content.profile.summary[state.locale]}</p>
      {cvUrl && <div className="drf-public-cv"><a className="drf-button" href={cvUrl} download><Download size={18} aria-hidden="true" />{t.downloadCv}</a><small>{t.publicCv}</small></div>}
    </div><p className="drf-team-note">{t.fiction}</p></div>
    <div className="drf-status-strip"><p role="status">{t.recruiterNotice}</p></div>
    <div id="drf-content" tabIndex={-1} className="drf-content">
      {content.zones.map((item, index) => <section key={item.id} className="drf-recruiter-zone" aria-labelledby={`drf-zone-${item.id}`}>
        <div className="drf-section-heading"><p className="drf-code">0{index + 1} / DRF ENGINEERING</p><h2 id={`drf-zone-${item.id}`} tabIndex={-1}>{item.label[state.locale]}</h2><p className="drf-muted">{item.summary[state.locale]}</p></div>
        <ZoneContent content={content} locale={state.locale} zoneId={item.id} recruiter selectedProjectId={state.target.projectId} onProject={onProject} />
      </section>)}
    </div>
    <footer className="drf-footer"><span>DRF ENGINEERING / {content.profile.name}</span><div className="drf-links">{content.profile.contactLinks.map(link => <a key={link.id} href={link.url} target="_blank" rel="noopener noreferrer">{link.label[state.locale]} ↗</a>)}</div><p className="drf-footer-credits">{t.credits3d} {t.disclaimer}</p></footer>
  </>
}
