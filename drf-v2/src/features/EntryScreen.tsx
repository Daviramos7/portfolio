import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { ArrowRight, ArrowUpRight, BookOpen, Gauge } from 'lucide-react'
import drf01RearUrl from '../assets/drf01-rear.svg?inline'
import type { Locale, ViewMode } from '../contracts/index.ts'
import {
  ENTRY_LAUNCH_DURATION_MS,
  ENTRY_LIGHT_COUNT,
  ENTRY_LIGHT_FADE_MS,
  ENTRY_REDUCED_LAUNCH_DURATION_MS,
  ENTRY_RED_INITIAL_DELAY_MS,
  ENTRY_RED_STEP_MS,
  entryLabels,
} from './entryScreen.ts'
import './entryScreen.css'

type EntryScreenProps = Readonly<{
  locale: Locale
  profileName: string
  reducedMotion: boolean
  onChoose: (mode: ViewMode) => void
}>

type EntryPhase = 'arming' | 'ready' | 'launching'

const LIGHT_SLOTS = [1, 2, 3, 4, 5] as const

/**
 * Camada de arrancada. Com `warmupStep` (luzes já acesas), é uma cópia praticamente invisível montada só durante as
 * luzes vermelhas, para o Chrome compilar blur, máscara e perspectiva antes do clique (M37). Um grupo de efeitos por
 * luz, para não somar tudo numa pausa só. Sem os atributos data-entry-* da camada real.
 */
function LaunchLayer({ warmupStep }: Readonly<{ warmupStep?: number }>) {
  const warmup = warmupStep !== undefined
  const active = warmup ? undefined : 'active'
  const shows = (step: number) => !warmup || warmupStep >= step
  return (
    <div className={warmup ? 'drf-entry-launch-layer drf-entry-warmup' : 'drf-entry-launch-layer'} data-entry-launch={active} aria-hidden="true">
      {/* Verde da largada: só na cópia; o real vive no fundo. */}
      {warmup && <><div className="drf-entry-wash drf-entry-wash-green" /><div className="drf-entry-green-flare" /></>}
      {shows(2) && <div className="drf-entry-road-stage" data-entry-road={active}>
        <div className="drf-entry-road-plane">
          <div className="drf-entry-road-surface">
            <span className="drf-road-edge drf-road-edge-left" />
            <span className="drf-road-edge drf-road-edge-right" />
            <span className="drf-road-dash-track drf-road-dash-left" />
            <span className="drf-road-dash-track drf-road-dash-center" />
            <span className="drf-road-dash-track drf-road-dash-right" />
            <span className="drf-road-bars" />
          </div>
        </div>
      </div>}

      {shows(3) && <div className="drf-entry-chase-lane">
        <div className="drf-entry-car-wrap" data-entry-car={warmup ? undefined : 'drf01'} data-car-view={warmup ? undefined : 'rear'}>
          {shows(4) && <div className="drf-entry-rear-trail" data-entry-trail={active}>
            <span className="drf-entry-rear-ground-glow" />
            <span className="drf-entry-rear-core-jet" />
            <span className="drf-entry-rear-wake drf-entry-rear-wake-left" />
            <span className="drf-entry-rear-wake drf-entry-rear-wake-right" />
            <span className="drf-entry-rear-rain-streak" />
          </div>}
          <img
            src={drf01RearUrl}
            alt=""
            className="drf-entry-car"
            width={360}
            height={201}
            decoding="sync"
            draggable={false}
          />
        </div>
      </div>}
    </div>
  )
}

export function EntryScreen({ locale, profileName, reducedMotion, onChoose }: EntryScreenProps) {
  const t = entryLabels[locale]
  const dialogRef = useRef<HTMLDivElement>(null)
  const firstButtonRef = useRef<HTMLButtonElement>(null)
  const launchingRef = useRef(false)
  const timersRef = useRef<number[]>([])
  const rafsRef = useRef<number[]>([])

  const [phase, setPhase] = useState<EntryPhase>('arming')
  const [redLights, setRedLights] = useState<number>(0)
  const [targetMode, setTargetMode] = useState<ViewMode | null>(null)

  const clearScheduled = useCallback(() => {
    for (const id of timersRef.current) window.clearTimeout(id)
    timersRef.current = []
    for (const id of rafsRef.current) window.cancelAnimationFrame(id)
    rafsRef.current = []
  }, [])

  const scheduleAfterPaint = useCallback((delayMs: number, fn: () => void) => {
    const rafId = window.requestAnimationFrame(() => {
      const timerId = window.setTimeout(fn, delayMs)
      timersRef.current.push(timerId)
    })
    rafsRef.current.push(rafId)
  }, [])

  const effectiveReducedMotion = reducedMotion
    || (typeof window !== 'undefined'
      && typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches)

  const triggerChoice = useCallback((mode: ViewMode) => {
    if (launchingRef.current) return
    launchingRef.current = true
    clearScheduled()
    setRedLights(0)
    setTargetMode(mode)
    setPhase('launching')

    const prefersReduced = reducedMotion
      || (typeof window !== 'undefined'
        && typeof window.matchMedia === 'function'
        && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
    const durationMs = prefersReduced ? ENTRY_REDUCED_LAUNCH_DURATION_MS : ENTRY_LAUNCH_DURATION_MS
    // Inicia a contagem após o primeiro frame pintado do verde para não encurtar a transição em load pesado.
    scheduleAfterPaint(durationMs, () => {
      onChoose(mode)
    })
  }, [clearScheduled, onChoose, reducedMotion, scheduleAfterPaint])

  useEffect(() => {
    firstButtonRef.current?.focus({ preventScroll: true })
  }, [])

  useEffect(() => {
    // Encadeia cada passo após o paint real do passo anterior: mesmo se o WebGL atrás causar
    // um bloqueio inicial no main thread, as 5 luzes continuam acendendo 1 -> 5 sem colapsar.
    let cancelled = false
    const advance = (slot: number) => {
      if (cancelled || launchingRef.current) return
      if (slot <= ENTRY_LIGHT_COUNT) {
        setRedLights(slot)
        const nextDelay = slot < ENTRY_LIGHT_COUNT ? ENTRY_RED_STEP_MS : ENTRY_LIGHT_FADE_MS
        scheduleAfterPaint(nextDelay, () => advance(slot + 1))
      } else {
        setPhase('ready')
      }
    }

    const firstRaf = window.requestAnimationFrame(() => {
      if (cancelled || launchingRef.current) return
      scheduleAfterPaint(ENTRY_RED_INITIAL_DELAY_MS, () => advance(1))
    })
    rafsRef.current.push(firstRaf)

    return () => {
      cancelled = true
      clearScheduled()
    }
  }, [clearScheduled, scheduleAfterPaint])

  useEffect(() => {
    const onGlobalKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      triggerChoice('immersive')
    }
    window.addEventListener('keydown', onGlobalKey, true)
    return () => window.removeEventListener('keydown', onGlobalKey, true)
  }, [triggerChoice])

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (launchingRef.current) {
      if (event.key === 'Tab' || event.key === 'Escape') event.preventDefault()
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      triggerChoice('immersive')
      return
    }
    if (event.key !== 'Tab' || !dialogRef.current) return
    const focusable = [...dialogRef.current.querySelectorAll<HTMLElement>('button:not([disabled])')]
    if (focusable.length === 0) return
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  const signalState = phase === 'launching' ? 'green' : redLights > 0 ? 'red' : 'standby'
  const launchCarActive = phase === 'launching' && !effectiveReducedMotion

  return (
    <div
      className="drf-entry"
      lang={locale}
      data-reduced-motion={effectiveReducedMotion ? 'true' : 'false'}
      data-phase={phase}
      data-red-lights={phase === 'launching' ? 0 : redLights}
      data-signal={signalState}
      data-target-mode={targetMode ?? ''}
      data-launch-car={launchCarActive ? 'active' : 'none'}
    >
      <div className="drf-entry-backdrop" aria-hidden="true">
        <div className="drf-entry-wash drf-entry-wash-red" />
        <div className="drf-entry-wash drf-entry-wash-green" />
        <div className="drf-entry-vignette" />
        <svg
          className="drf-entry-perspective"
          viewBox="0 0 1440 900"
          preserveAspectRatio="xMidYMid slice"
          fill="none"
          focusable="false"
        >
          {/* Perspectiva genérica de reta de largada convergindo sob o pórtico */}
          <line x1="720" y1="310" x2="110" y2="900" className="drf-track-edge" />
          <line x1="720" y1="310" x2="1330" y2="900" className="drf-track-edge" />
          <line x1="720" y1="310" x2="360" y2="900" className="drf-track-guide" />
          <line x1="720" y1="310" x2="1080" y2="900" className="drf-track-guide" />
          <line x1="720" y1="340" x2="720" y2="900" className="drf-track-center" />
          <line x1="430" y1="560" x2="1010" y2="560" className="drf-track-cross" />
          <line x1="320" y1="680" x2="1120" y2="680" className="drf-track-cross" />
          <line x1="190" y1="815" x2="1250" y2="815" className="drf-track-cross" />
          <path d="M510 618 L510 594 L625 594 L625 618" className="drf-grid-box" />
          <path d="M815 655 L815 628 L940 628 L940 655" className="drf-grid-box" />
        </svg>
        <div className="drf-entry-green-flare" />
      </div>

      <div
        ref={dialogRef}
        className="drf-entry-stage"
        role="dialog"
        aria-modal="true"
        aria-label={t.dialogLabel}
        aria-describedby="drf-entry-subtitle"
        onKeyDown={handleKeyDown}
      >
        <div className="drf-entry-camera" aria-hidden="true">
          <div className="drf-gantry-rig">
            <div className="drf-gantry-struts">
              <span className="drf-gantry-strut" />
              <span className="drf-gantry-strut" />
            </div>

            <div className="drf-gantry-beam">
              <span className="drf-entry-mark">DRF</span>
              <span className="drf-entry-kicker">{t.kicker}</span>
            </div>

            <div className="drf-gantry-pods">
              {LIGHT_SLOTS.map(slot => {
                const redLit = phase !== 'launching' && redLights >= slot
                const greenLit = phase === 'launching'
                return (
                  <div key={slot} className="drf-gantry-pod" data-light-slot={slot}>
                    <span className="drf-gantry-pod-index">0{slot}</span>
                    <div className="drf-lamp-bezel">
                      <span
                        className="drf-lamp drf-lamp-red"
                        data-lit={redLit ? 'true' : 'false'}
                      />
                    </div>
                    <div className="drf-lamp-bezel">
                      <span
                        className="drf-lamp drf-lamp-green"
                        data-lit={greenLit ? 'true' : 'false'}
                      />
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        </div>

        <div className="drf-entry-console">
          <div className="drf-entry-intro">
            <h1 id="drf-entry-title" className="drf-entry-title">{profileName}</h1>
            <p id="drf-entry-subtitle" className="drf-entry-subtitle">{t.subtitle}</p>
          </div>

          <div className="drf-entry-actions">
            <button
              ref={firstButtonRef}
              type="button"
              className="drf-entry-choice drf-entry-choice-summary"
              data-entry-action="recruiter"
              onClick={() => triggerChoice('recruiter')}
            >
              <span className="drf-entry-choice-top">
                <BookOpen size={20} aria-hidden="true" className="drf-entry-choice-icon" />
                <span className="drf-entry-choice-label">{t.summaryTitle}</span>
                <ArrowUpRight size={18} aria-hidden="true" className="drf-entry-choice-arrow" />
              </span>
              <span className="drf-entry-choice-hint">{t.summaryHint}</span>
            </button>

            <button
              type="button"
              className="drf-entry-choice drf-entry-choice-garage"
              data-entry-action="immersive"
              onClick={() => triggerChoice('immersive')}
            >
              <span className="drf-entry-choice-top">
                <Gauge size={20} aria-hidden="true" className="drf-entry-choice-icon" />
                <span className="drf-entry-choice-label">{t.garageTitle}</span>
                <ArrowRight size={18} aria-hidden="true" className="drf-entry-choice-arrow" />
              </span>
              <span className="drf-entry-choice-hint">{t.garageHint}</span>
            </button>
          </div>

          <p className="drf-entry-footnote">
            <span className="drf-entry-esc-hint">{t.escHint}</span>
            <span className="drf-entry-hint-sep" aria-hidden="true"> · </span>
            <span className="drf-entry-switch-hint">{t.switchHint}</span>
          </p>
        </div>
      </div>

      {phase === 'arming' && redLights > 0 && !effectiveReducedMotion && <LaunchLayer warmupStep={redLights} />}
      {launchCarActive && <LaunchLayer />}

      <div className="drf-entry-veil" aria-hidden="true" />
    </div>
  )
}
