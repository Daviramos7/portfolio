import { useEffect, useRef, type RefObject } from 'react'
import { Activity, Pause, Settings, Volume2, VolumeX } from 'lucide-react'
import type { PortfolioShellProps } from '../contracts/index.ts'
import { uiLabels } from './uiLabels.ts'
import { qualityLevels } from '../app/browserEnvironment.ts'
import { closeDetailsOnEscape } from './detailsEscape.ts'

type Props = Pick<PortfolioShellProps, 'state' | 'actions'> & {
  inline?: boolean
  detailsRef?: RefObject<HTMLDetailsElement | null>
  onOpen?: () => void
}

// M30b: Áudio (com volume), Ambiente, Movimento e Gráficos agrupados em um único botão de engrenagem.
// Estados, padrões e regras de reduced motion / no-WebGL permanecem intactos.
export function EnvironmentControls({ state, actions, inline = false, detailsRef, onOpen }: Props) {
  const t = uiLabels(state.locale)
  const localRef = useRef<HTMLDetailsElement>(null)
  const gearRef = detailsRef ?? localRef
  const audioEnabled = state.audio === 'on' || state.audio === 'requested'
  const audioLabel = { off: t.audioOff, on: t.audioOn, requested: t.audioRequested, unavailable: t.audioUnavailable }[state.audio]
  const sceneLabel = { idle: t.sceneIdle, loading: t.sceneLoading, ready: t.enabled, unavailable: t.sceneUnavailable, error: t.sceneError }[state.renderStatus]
  const ambientActive = state.renderStatus === 'ready' && state.ambientEnabled && !state.reducedMotion && !state.panelOpen
  const ambientLabel = state.renderStatus !== 'ready' ? sceneLabel : state.reducedMotion ? t.motionRestricted : state.ambientEnabled ? state.panelOpen ? t.paused : t.enabled : t.disabled

  useEffect(() => {
    if (inline) return
    const closeOutside = (event: PointerEvent) => {
      const node = gearRef.current
      if (!node?.open) return
      if (event.target instanceof Node && !node.contains(event.target)) node.open = false
    }
    document.addEventListener('pointerdown', closeOutside)
    return () => document.removeEventListener('pointerdown', closeOutside)
  }, [gearRef, inline])

  const audioButton = <button id="drf-audio-toggle" type="button" aria-pressed={audioEnabled} aria-describedby="drf-audio-policy" disabled={!audioEnabled && state.renderStatus !== 'ready'} title={t.audioOptIn} onClick={() => { void actions.setAudioEnabled(!audioEnabled) }}>
    {audioEnabled ? <Volume2 size={16} aria-hidden="true" /> : <VolumeX size={16} aria-hidden="true" />}
    <span>{t.audio}<small aria-live="polite">{audioLabel}</small></span>
  </button>

  const volumeControl = <label className="drf-volume-control" htmlFor="drf-audio-volume">
    <span>{t.volume}<output htmlFor="drf-audio-volume">{Math.round(state.audioVolume * 100)}%</output></span>
    <input id="drf-audio-volume" type="range" min="0" max="1" step="0.01" value={state.audioVolume} aria-valuetext={`${Math.round(state.audioVolume * 100)}%`} title={t.volumeHint} onChange={event => actions.setAudioVolume(Number(event.currentTarget.value))} />
  </label>

  const ambientButton = <button id="drf-ambient-toggle" type="button" aria-pressed={ambientActive} disabled={state.reducedMotion || state.renderStatus !== 'ready'} title={state.renderStatus !== 'ready' ? sceneLabel : state.reducedMotion ? t.reduced : state.panelOpen ? t.reading : t.ambient} aria-label={`${t.ambient}: ${ambientLabel}`} onClick={() => actions.setAmbientEnabled(!state.ambientEnabled)}>
    {ambientActive ? <Activity size={16} aria-hidden="true" /> : <Pause size={16} aria-hidden="true" />}
    <span>{t.environmentShort}<small aria-live="polite">{ambientLabel}</small></span>
  </button>

  const motionOptions = <>
    <fieldset className="drf-motion-fieldset"><legend>{t.motion}</legend>
      <div className="drf-radio-group drf-motion-radios">
        {(['system', 'cinematic', 'reduced'] as const).map(choice => <label key={choice} data-choice={choice}>
          <input type="radio" name="drf-motion" value={choice} checked={state.motionPreference === choice} onChange={() => actions.setMotionPreference(choice)} /><span>{choice === 'reduced' ? t.motionReduced : t[choice]}</span>
        </label>)}
      </div>
    </fieldset>
    <p className="drf-control-note" aria-live="polite">{state.systemReducedMotion ? t.systemReduction : t.systemFullMotion} {state.reducedMotion ? t.reduced : t.motionActive}</p>
    {state.motionPreference === 'cinematic' && state.systemReducedMotion && <p className="drf-control-note">{t.motionOverride}</p>}
    <small className="drf-control-hint">{t.sessionOnly}</small>
  </>

  const qualityName = { auto: t.qualityAuto, light: t.qualityLight, high: t.qualityHigh, max: t.qualityMax }
  const qualityOptions = <>
    <fieldset className="drf-quality-fieldset"><legend>{t.quality}</legend>
      <div className="drf-radio-group drf-quality-radios">
        {qualityLevels.map(choice => <label key={choice} data-choice={choice}>
          <input type="radio" name="drf-quality" value={choice} checked={state.qualityLevel === choice} onChange={() => actions.setQualityLevel(choice)} /><span>{qualityName[choice]}</span>
        </label>)}
      </div>
    </fieldset>
    <p className="drf-control-note" aria-live="polite">{state.qualityReduced ? t.qualityReduced : state.qualityLevel === 'max' ? t.qualityMaxWarning : state.qualityLevel === 'auto' ? t.qualityAutoHint : ''}</p>
    <small className="drf-control-hint">{t.qualitySaved}</small>
  </>

  if (inline) {
    return <div className="drf-hud-environment drf-hud-environment-inline drf-gear-section" role="group" aria-label={t.settings}>
      <span id="drf-audio-policy" className="drf-sr-only">{t.audioOptIn}</span>
      <p className="drf-gear-heading"><Settings size={14} aria-hidden="true" /><span>{t.settings}</span></p>
      <div className="drf-gear-toggles">
        {audioButton}
        {ambientButton}
      </div>
      {volumeControl}
      <div className="drf-motion-inline">{motionOptions}</div>
      <div className="drf-motion-inline drf-quality-inline">{qualityOptions}</div>
    </div>
  }

  return <details ref={gearRef} className="drf-gear-control drf-motion-control" name="drf-hud-popover" onKeyDown={closeDetailsOnEscape} onToggle={event => { if (event.currentTarget.open) onOpen?.() }}>
    <summary className="drf-gear-summary" aria-label={t.settings} title={t.settings}>
      <Settings size={18} aria-hidden="true" />
    </summary>
    <div className="drf-gear-panel drf-motion-options" role="group" aria-label={t.settings}>
      <span id="drf-audio-policy" className="drf-sr-only">{t.audioOptIn}</span>
      <p className="drf-gear-heading"><Settings size={14} aria-hidden="true" /><span>{t.settings}</span></p>
      <div className="drf-gear-toggles">
        {audioButton}
        {ambientButton}
      </div>
      {volumeControl}
      <div className="drf-gear-block">{motionOptions}</div>
      <div className="drf-gear-block drf-quality-inline">{qualityOptions}</div>
    </div>
  </details>
}
