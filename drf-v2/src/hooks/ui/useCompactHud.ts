import { useSyncExternalStore } from 'react'

// M16 fila 15 + fix celular deitado: HUD enxuto em celular retrato (≤ 480 px) e paisagem baixa (altura ≤ 500 px).
// Desktop normal (1440×900) e tablet seguem o layout de antes.
const compactHudMedia = '(max-width: 480px), (max-height: 500px) and (orientation: landscape)'
const query = () => window.matchMedia(compactHudMedia)
const subscribe = (notify: () => void) => {
  const media = query()
  media.addEventListener('change', notify)
  return () => media.removeEventListener('change', notify)
}

export function useCompactHud() {
  return useSyncExternalStore(subscribe, () => query().matches, () => false)
}
