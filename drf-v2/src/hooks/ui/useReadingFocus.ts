import { useCallback, useEffect, useRef } from 'react'
import type { PortfolioShellProps } from '../../contracts/index.ts'

// Inline reading regions leave Tab free to reach the navigation; no modal trap.
export function useReadingFocus({ state, actions }: Pick<PortfolioShellProps, 'state' | 'actions'>) {
  const openerRef = useRef<HTMLElement | null>(null)
  const headingRef = useRef<HTMLHeadingElement | null>(null)
  const recruiter = state.mode === 'recruiter'
  const wasRecruiterRef = useRef(recruiter)

  useEffect(() => {
    if (wasRecruiterRef.current && !recruiter) document.getElementById('drf-inspect')?.focus({ preventScroll: true })
    wasRecruiterRef.current = recruiter
  }, [recruiter])

  useEffect(() => {
    // Selection is a showcase intent, not an implicit request to open reading.
    // The controller owns navigation; only recruiter is always a reading mode.
    if (recruiter) actions.setPanelOpen(true)
  }, [actions, recruiter, state.target.projectId, state.target.zoneId])

  const mountedRef = useRef(false)

  useEffect(() => {
    if (recruiter) return
    if (!mountedRef.current) {
      mountedRef.current = true
      if (state.panelOpen) headingRef.current?.focus({ preventScroll: true })
      return
    }
    if (state.panelOpen) headingRef.current?.focus({ preventScroll: true })
    else if (document.activeElement === document.body || document.activeElement?.closest('.drf-hud-nav')) {
      document.querySelector<HTMLElement>('.drf-hud-nav [aria-current]')?.focus({ preventScroll: true })
    }
  }, [recruiter, state.panelOpen, state.target.projectId, state.target.zoneId])

  const close = useCallback(() => {
    actions.setPanelOpen(false)
    requestAnimationFrame(() => {
      const fallback = document.getElementById('drf-inspect') ?? document.querySelector<HTMLElement>('.drf-zone-nav [aria-current]')
      const target = openerRef.current?.isConnected ? openerRef.current : fallback
      target?.focus({ preventScroll: true })
    })
  }, [actions])

  useEffect(() => {
    if (!state.panelOpen || recruiter) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); close() }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [close, recruiter, state.panelOpen])

  return { openerRef, headingRef, close }
}
