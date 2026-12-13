import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type TouchEvent } from 'react'
import { ArrowLeft, ArrowRight, ArrowUpRight, BookOpen, ChevronDown, ChevronUp, Crosshair, Download, Globe, SlidersHorizontal, X } from 'lucide-react'
import type { PortfolioShellProps, Project } from '../contracts/index.ts'
import { cvUrlFor } from '../content/portfolio.ts'
import { uiLabels } from './uiLabels.ts'
import { EnvironmentControls } from './EnvironmentControls.tsx'
import { useCompactHud } from '../hooks/ui/useCompactHud.ts'
import { closeDetailsOnEscape } from './detailsEscape.ts'
import { CollectionButton, ShowcaseOverlay } from './ShowcaseOverlay.tsx'
import { showcaseEvent } from '../scene/showcase/showcaseCatalog.ts'
import './showcase.css'
import { FirstVisitGuide, GuideButton } from './FirstVisitGuide.tsx'
import { guideEvent } from './firstVisitGuide.ts'

type Props = PortfolioShellProps & {
  program: Project | undefined
  onChoose: (project: Project) => void
  onInspect: (trigger: HTMLButtonElement) => void
  onClose: () => void
  entryOpen?: boolean
}

export function ImmersiveHud({ content, state, actions, program, onChoose, onInspect, onClose, entryOpen = false }: Props) {
  const t = uiLabels(state.locale)
  const zone = content.zones.find(zone => zone.id === state.target.zoneId)
  const zoneIndex = content.zones.findIndex(zone => zone.id === state.target.zoneId)
  const projectIndex = content.projects.findIndex(project => project.id === program?.id)
  const inGarage = state.target.zoneId === 'garage'
  const sceneLabel = { idle: t.sceneIdle, loading: t.sceneLoading, ready: t.ready, unavailable: t.sceneUnavailable, error: t.sceneError }[state.renderStatus]
  const shortLabels = { garage: t.garageShort, telemetry: t.telemetryShort, 'pit-wall': t.pitShort, 'driver-profile': t.driverShort, 'strategy-room': t.strategyShort }
  const programCount = `${String(projectIndex + 1).padStart(2, '0')} / ${String(content.projects.length).padStart(2, '0')}`
  // M16 fila 15: no celular (≤ 480 px) a ficha de programas começa recolhida e o resto do HUD vai para um menu único.
  const compact = useCompactHud()
  const [sheetOpen, setSheetOpen] = useState(false)
  const sheet = compact && inGarage ? (sheetOpen ? 'open' : 'closed') : undefined
  const toggleRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDetailsElement>(null)
  const gearRef = useRef<HTMLDetailsElement>(null)
  const touchStart = useRef<number | null>(null)

  const closePopovers = useCallback((returnMenuFocus = false) => {
    if (gearRef.current?.open) gearRef.current.open = false
    if (menuRef.current?.open) {
      menuRef.current.open = false
      if (returnMenuFocus) menuRef.current.querySelector('summary')?.focus({ preventScroll: true })
    }
  }, [])

  useEffect(() => {
    const onModalOpen = () => closePopovers(false)
    const onOutsidePointer = (event: PointerEvent) => {
      const node = menuRef.current
      if (!node?.open) return
      if (event.target instanceof Node && !node.contains(event.target)) node.open = false
    }
    window.addEventListener(showcaseEvent, onModalOpen)
    window.addEventListener(guideEvent, onModalOpen)
    document.addEventListener('pointerdown', onOutsidePointer)
    return () => {
      window.removeEventListener(showcaseEvent, onModalOpen)
      window.removeEventListener(guideEvent, onModalOpen)
      document.removeEventListener('pointerdown', onOutsidePointer)
    }
  }, [closePopovers])

  const collapseSheet = () => { setSheetOpen(false); toggleRef.current?.focus({ preventScroll: true }) }
  const onSheetKey = (event: KeyboardEvent<HTMLElement>) => {
    if (sheet !== 'open' || event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    collapseSheet()
  }
  const onSheetTouchStart = (event: TouchEvent<HTMLElement>) => { touchStart.current = event.touches[0]?.clientY ?? null }
  const onSheetTouchEnd = (event: TouchEvent<HTMLElement>) => {
    const start = touchStart.current
    touchStart.current = null
    const end = event.changedTouches[0]?.clientY
    // Arrastar para baixo ≥ 48 px recolhe a ficha aberta.
    if (sheet === 'open' && start !== null && end !== undefined && end - start >= 48) collapseSheet()
  }

  const localeGroup = <div className="drf-hud-locale" role="group" aria-label={t.locale}>
    <Globe size={15} aria-hidden="true" className="drf-locale-icon" />
    <button type="button" lang="pt" aria-pressed={state.locale === 'pt'} aria-label="Português" onClick={() => actions.setLocale('pt')}>PT</button>
    <span className="drf-locale-sep" aria-hidden="true">/</span>
    <button type="button" lang="en" aria-pressed={state.locale === 'en'} aria-label="English" onClick={() => actions.setLocale('en')}>EN</button>
  </div>

  const exploreGroup = <div className="drf-hud-group" role="group" aria-label={t.exploreGroup}>
    <CollectionButton state={state} onBeforeOpen={() => closePopovers(compact)} />
    <GuideButton state={state} onBeforeOpen={() => closePopovers(compact)} />
  </div>

  const cvUrl = cvUrlFor(content.profile, state.locale)
  const cvButton = cvUrl ? <a className="drf-cv-switch" href={cvUrl} download aria-label={t.downloadCv} title={t.downloadCv} onClick={() => closePopovers(false)}>
    <Download size={16} aria-hidden="true" /><span>{t.cvShort}</span>
  </a> : null

  const changeProgram = (offset: number) => {
    const next = content.projects[(projectIndex + offset + content.projects.length) % content.projects.length]
    if (next) onChoose(next)
  }

  return <>
    <ShowcaseOverlay state={state} />
    <FirstVisitGuide state={state} paused={entryOpen} />
    <header className="drf-hud-header">
      <div className="drf-hud-brand">
        <h1 className="drf-hud-mark">DRF</h1>
      </div>
      {compact ? <div className="drf-hud-mobile-actions">
        <details ref={menuRef} className="drf-hud-menu" name="drf-hud-popover" onKeyDown={closeDetailsOnEscape}>
          <summary aria-label={`${t.menu}: ${t.menuHint}`}><SlidersHorizontal size={16} aria-hidden="true" /><span>{t.menu}</span></summary>
          <div className="drf-hud-menu-panel">
            {localeGroup}
            {exploreGroup}
            <EnvironmentControls state={state} actions={actions} inline />
          </div>
        </details>
        <div className="drf-hud-tools">
          {cvButton}
          <button type="button" className="drf-recruiter-switch" onClick={() => { closePopovers(false); actions.setMode('recruiter') }} aria-label={t.cvLabel}>
            <BookOpen size={16} aria-hidden="true" /><span>Recruiter</span>
          </button>
        </div>
      </div> : <div className="drf-hud-tools">
        <EnvironmentControls state={state} actions={actions} detailsRef={gearRef} />
        {localeGroup}
        {exploreGroup}
        {cvButton}
        <button type="button" className="drf-recruiter-switch" onClick={() => { closePopovers(false); actions.setMode('recruiter') }} aria-label={t.cvLabel}>
          <BookOpen size={16} aria-hidden="true" /><span>Recruiter</span>
        </button>
      </div>}
    </header>

    <nav className="drf-zone-nav drf-hud-nav" aria-label={t.navigation}>
      {content.zones.map((item, index) => <button type="button" key={item.id} aria-label={item.label[state.locale]} aria-current={item.id === state.target.zoneId ? 'location' : undefined} onClick={() => { closePopovers(false); actions.navigate({ zoneId: item.id, projectId: null }) }}>
        <span className="drf-nav-index" aria-hidden="true">0{index + 1}</span>
        <span className="drf-nav-label">{item.label[state.locale]}</span>
        <span className="drf-nav-short" aria-hidden="true">{shortLabels[item.id]}</span>
      </button>)}
    </nav>

    <div className="drf-zone-coordinate" aria-hidden="true"><span>DRF–01</span><span>{t.zonePosition} 0{zoneIndex + 1} / 05</span></div>

    <section id="drf-showcase" className="drf-showcase" aria-label={zone?.label[state.locale]} data-compact={compact || undefined} data-sheet={sheet} onKeyDown={onSheetKey} onTouchStart={sheet ? onSheetTouchStart : undefined} onTouchEnd={sheet ? onSheetTouchEnd : undefined}>
      <div className="drf-showcase-toolbar">
        {sheet ? <button ref={toggleRef} type="button" className="drf-showcase-toggle" aria-expanded={sheetOpen} aria-controls="drf-showcase" aria-label={`${sheetOpen ? t.hidePrograms : t.showPrograms}: ${programCount}, ${program?.title[state.locale] ?? ''}`} onClick={() => { closePopovers(false); setSheetOpen(open => !open) }}>
          <span className="drf-showcase-toggle-head"><span className="drf-code">{t.programs}</span><span className="drf-program-count">{programCount}</span>{sheetOpen ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronUp size={16} aria-hidden="true" />}</span>
          {!sheetOpen && <span className="drf-showcase-toggle-title" aria-hidden="true">{program?.title[state.locale]}</span>}
        </button> : <>
        <p className="drf-code">{inGarage ? t.programs : t.briefing}</p>
        <span className="drf-program-count">{inGarage ? programCount : `0${zoneIndex + 1} / 05`}</span>
        </>}
      </div>
      {inGarage && program && (
        <div className="drf-program-identity" data-program-id={program.id}>
          <h2 className="drf-program-title" aria-live="polite" aria-atomic="true">
            <span key={`${program.id}/${state.locale}`}>{program.title[state.locale]}</span>
          </h2>
          <div className="drf-program-position" aria-hidden="true">
            {Array.from({ length: content.projects.length }, (_, position) => (
              <span key={position} data-active={position === projectIndex} />
            ))}
          </div>
        </div>
      )}
      <div className="drf-showcase-command">
      {inGarage && program ? <>
        <div className="drf-program-selector" role="group" aria-label={t.chooseProgram}>
        <button type="button" onClick={() => changeProgram(-1)} aria-label={t.previous}><ArrowLeft size={16} aria-hidden="true" /></button>
        <select id="drf-program-select" aria-label={t.chooseProgram} value={program.id} onChange={event => {
          const next = content.projects.find(project => project.id === event.target.value)
          if (next) onChoose(next)
        }}>{content.projects.map((project, index) => <option key={project.id} value={project.id}>{String(index + 1).padStart(2, '0')} — {project.title[state.locale]}</option>)}</select>
        <button type="button" onClick={() => changeProgram(1)} aria-label={t.next}><ArrowRight size={16} aria-hidden="true" /></button>
      </div></> : <div className="drf-showcase-copy" key={zone?.id}><h2 aria-live="polite" aria-atomic="true">{zone?.label[state.locale]}</h2></div>}
      <button id="drf-inspect" type="button" className="drf-inspect" aria-label={state.panelOpen ? t.close : t.inspect} title={state.panelOpen ? t.close : t.inspect} data-reading={state.panelOpen} aria-expanded={state.panelOpen} aria-controls={state.panelOpen ? 'drf-reading' : undefined} onClick={event => { closePopovers(false); if (state.panelOpen) onClose(); else onInspect(event.currentTarget) }}>
        {state.panelOpen ? <X size={16} aria-hidden="true" /> : <Crosshair size={16} aria-hidden="true" />}
      </button>
      </div>
      {inGarage && program && (
        <div className="drf-program-context" hidden={state.panelOpen}>
          <div className="drf-program-context-copy">
            <p className="drf-program-summary">{program.summary[state.locale]}</p>
            {program.technologies.length > 0 && (
              <ul className="drf-program-stack" aria-label={t.stack}>
                {program.technologies.slice(0, 4).map(technology => <li key={technology}>{technology}</li>)}
              </ul>
            )}
          </div>
          <div className="drf-program-context-actions">
            <button id="drf-open-case" type="button" onClick={event => onInspect(event.currentTarget)}>{t.openProject}<ArrowUpRight size={14} aria-hidden="true" /></button>
            {program.repositoryUrl && <a href={program.repositoryUrl} target="_blank" rel="noopener noreferrer">{t.repository}<ArrowUpRight size={14} aria-hidden="true" /></a>}
            {program.demoUrl && <a href={program.demoUrl} target="_blank" rel="noopener noreferrer">{t.demoShort}<ArrowUpRight size={14} aria-hidden="true" /></a>}
          </div>
        </div>
      )}
    </section>

    <footer className="drf-hud-status">
      <p className="drf-scene-status" role="status"><span className="drf-status-indicator" data-ready={state.renderStatus === 'ready'} aria-hidden="true" />{sceneLabel}</p>
      <span className="drf-hud-credit"><span className="drf-hud-credit-prefix">{t.by} </span>{content.profile.name}</span>
    </footer>
  </>
}
