import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import type { SceneProps, ViewMode } from './contracts/index.ts'
import { portfolioContent } from './content/portfolio.ts'
import { validatePortfolioContent } from './content/validate.ts'
import { useExperience } from './app/useExperience.ts'
import { SceneBoundary } from './app/SceneBoundary.tsx'
import { PortfolioShell } from './features/PortfolioShell.tsx'
import { EntryScreen } from './features/EntryScreen.tsx'
import { recordEntryChoice, shouldShowEntryScreen } from './features/entryScreen.ts'
import './App.css'

validatePortfolioContent(portfolioContent)
const SceneRoot = lazy(() => import('./scene/SceneRoot.tsx').then(module => ({ default: module.SceneRoot })))

function SceneLoading({ onEvent }: Pick<SceneProps, 'onEvent'>) {
  useEffect(() => { onEvent({ type: 'SCENE_STATUS', status: 'loading' }) }, [onEvent])
  return null
}

function App() {
  const { state, actions, contentIndex, onSceneEvent, sceneAttempt, attachScene } = useExperience(portfolioContent)
  const [entryOpen, setEntryOpen] = useState(() =>
    typeof window === 'undefined' ? false : shouldShowEntryScreen(new URL(window.location.href), portfolioContent),
  )

  const handleEntryChoice = useCallback((mode: ViewMode) => {
    recordEntryChoice(mode)
    setEntryOpen(false)
    actions.setMode(mode)
    if (mode === 'recruiter') {
      window.scrollTo({ top: 0, behavior: 'instant' })
      return
    }
    requestAnimationFrame(() => {
      if (document.querySelector('[role="dialog"]')) return
      const canvas = document.querySelector<HTMLCanvasElement>('.drf-scene__canvas')
      if (canvas) {
        canvas.tabIndex = -1
        canvas.focus({ preventScroll: true })
      } else {
        document.getElementById('drf-inspect')?.focus({ preventScroll: true })
      }
    })
  }, [actions])

  return (
    <main className="drf-app" data-phase="integrated">
      <PortfolioShell content={portfolioContent} state={state} actions={actions} entryOpen={entryOpen}>
        {state.mode === 'immersive' && (
          <section className="drf-visual" aria-label={state.locale === 'pt' ? 'Experiência visual' : 'Visual experience'}>
            <SceneBoundary key={sceneAttempt} fallback={null} onError={() => onSceneEvent({ type: 'SCENE_STATUS', status: 'error' })}>
              <Suspense fallback={<SceneLoading onEvent={onSceneEvent} />}>
                <SceneRoot ref={attachScene} state={state} contentIndex={contentIndex} onEvent={onSceneEvent} entryOpen={entryOpen} />
              </Suspense>
            </SceneBoundary>
          </section>
        )}
      </PortfolioShell>
      {entryOpen && (
        <EntryScreen
          locale={state.locale}
          profileName={portfolioContent.profile.name}
          reducedMotion={state.reducedMotion}
          onChoose={handleEntryChoice}
        />
      )}
    </main>
  )
}

export default App
