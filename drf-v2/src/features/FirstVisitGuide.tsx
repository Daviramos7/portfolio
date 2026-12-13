import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { CircleHelp, X } from 'lucide-react'
import type { ExperienceState } from '../contracts/index.ts'
import { guideAlreadySeen, guideEvent, guideLabels, guideSteps, markGuideSeen, openGuide } from './firstVisitGuide.ts'
import './firstVisitGuide.css'

export function GuideButton({ state, inline = false, onBeforeOpen }: { state: ExperienceState; inline?: boolean; onBeforeOpen?: () => void }) {
  const t = guideLabels[state.locale]
  return <button type="button" className={inline ? 'drf-collection-switch drf-guide-switch' : 'drf-guide-switch drf-guide-icon'} onClick={() => { onBeforeOpen?.(); openGuide() }} aria-haspopup="dialog" aria-label={inline ? undefined : t.reopen} title={t.reopen}>
    {inline ? t.reopen : <CircleHelp size={18} aria-hidden="true" />}
  </button>
}

// Fila 27: shown once, after the scene is ready (the no-WebGL notice stays alone), only in the immersive view
// (ImmersiveHud is not mounted in Recruiter Mode). It never touches audio, camera or the reading panel.
export function FirstVisitGuide({ state, paused = false }: { state: ExperienceState; paused?: boolean }) {
  const t = guideLabels[state.locale]
  const [step, setStep] = useState<number | null>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const openerRef = useRef<Element | null>(null)
  const autoTried = useRef(false)

  const open = useCallback(() => {
    if (!dialogRef.current) openerRef.current = document.activeElement
    markGuideSeen()
    setStep(0)
  }, [])

  useEffect(() => {
    if (paused || autoTried.current || state.renderStatus !== 'ready' || state.panelOpen) return
    // Next frame: the scene's first frame paints before the guide, and React state is not set inside the effect.
    const frame = requestAnimationFrame(() => {
      autoTried.current = true
      if (!guideAlreadySeen()) open()
    })
    return () => cancelAnimationFrame(frame)
  }, [paused, state.renderStatus, state.panelOpen, open])

  useEffect(() => {
    window.addEventListener(guideEvent, open)
    return () => window.removeEventListener(guideEvent, open)
  }, [open])

  useEffect(() => { if (step !== null) dialogRef.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus({ preventScroll: true }) }, [step])

  const close = useCallback(() => {
    setStep(null)
    requestAnimationFrame(() => {
      if (dialogRef.current || document.querySelector('[role="dialog"]')) return // reopened or another dialog opened before this frame
      const opener = openerRef.current as HTMLElement | null
      if (opener && opener.isConnected && opener !== document.body && typeof opener.focus === 'function') { opener.focus({ preventScroll: true }); return }
      const canvas = document.querySelector<HTMLCanvasElement>('.drf-scene__canvas')
      if (canvas) { canvas.tabIndex = -1; canvas.focus({ preventScroll: true }) }
    })
  }, [])

  if (step === null) return null
  const current = guideSteps[step]
  const last = step === guideSteps.length - 1
  const titleId = 'drf-guide-title', bodyId = 'drf-guide-body'

  function keyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return }
    if (event.key !== 'Tab' || !dialogRef.current) return
    const focusable = [...dialogRef.current.querySelectorAll<HTMLElement>('button:not([disabled])')]
    if (!focusable.length) return
    const first = focusable[0], end = focusable[focusable.length - 1]
    if (event.shiftKey && document.activeElement === first) { end.focus(); event.preventDefault() }
    else if (!event.shiftKey && document.activeElement === end) { first.focus(); event.preventDefault() }
  }

  return <div className="drf-guide-backdrop" onClick={event => { if (event.target === event.currentTarget) close() }}>
    <div ref={dialogRef} className="drf-guide-dialog" role="dialog" aria-modal="true" aria-label={t.dialog} aria-describedby={bodyId} data-guide-step={current.id} onKeyDown={keyDown}>
      <header className="drf-guide-head">
        <p className="drf-guide-kicker">{t.dialog} <span>{t.step} {step + 1} / {guideSteps.length}</span></p>
        <button type="button" className="drf-guide-close" onClick={close} aria-label={t.close} title={t.close}><X size={18} aria-hidden="true" /></button>
      </header>
      <h2 id={titleId} className="drf-guide-title">{current.title[state.locale]}</h2>
      <p id={bodyId} className="drf-guide-body" aria-live="polite">{current.body[state.locale]}</p>
      <ol className="drf-guide-dots" aria-hidden="true">{guideSteps.map((item, index) => <li key={item.id} data-active={index === step || undefined} />)}</ol>
      <footer className="drf-guide-foot">
        {!last && <button type="button" className="drf-guide-skip" onClick={close}>{t.skip}</button>}
        <span className="drf-guide-spacer" />
        {step > 0 && <button type="button" className="drf-guide-step" onClick={() => setStep(step - 1)}>{t.previous}</button>}
        <button type="button" className="drf-guide-step drf-guide-primary" data-autofocus onClick={() => last ? close() : setStep(step + 1)}>{last ? t.done : t.next}</button>
      </footer>
    </div>
  </div>
}
