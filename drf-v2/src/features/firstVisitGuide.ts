import type { Locale } from '../contracts/index.ts'

// Fila 27: short first-visit guide. Text lives here (not in the component) so tests read it without a browser.
type Text = Readonly<Record<Locale, string>>
export type GuideStep = Readonly<{ id: string; title: Text; body: Text }>

export const guideStorageKey = 'drf-engineering.guide.v1'
export const guideEvent = 'drf:guide'

export const guideSteps: readonly GuideStep[] = [
  {
    id: 'stations',
    title: { pt: 'Cinco estações', en: 'Five stations' },
    body: {
      pt: 'A garagem tem 5 estações. Toque em 01–05 na barra de navegação e a câmera leva você até cada uma.',
      en: 'The garage has 5 stations. Tap 01–05 on the navigation bar and the camera takes you to each one.',
    },
  },
  {
    id: 'programs',
    title: { pt: 'Programas', en: 'Programs' },
    body: {
      pt: 'Na Garagem, a ficha "Programas" troca o projeto. A mira abre a leitura completa: problema, decisões e resultados.',
      en: 'In the Garage, the "Programs" card switches project. The crosshair opens the full read: problem, decisions and results.',
    },
  },
  {
    id: 'objects',
    title: { pt: 'Objetos e Coleção', en: 'Objects and Collection' },
    body: {
      pt: 'Tem objeto pessoal espalhado pela sala. Toque num deles para abrir a vitrine: arraste para girar, role ou pince para ampliar. O menu "Coleção" lista todos.',
      en: 'Personal objects are scattered around the room. Tap one to open the showcase: drag to turn, scroll or pinch to zoom. The "Collection" menu lists them all.',
    },
  },
  {
    id: 'shortcuts',
    title: { pt: 'Atalhos', en: 'Shortcuts' },
    body: {
      pt: 'Com pressa? O Recruiter Mode mostra tudo em texto, sem 3D. Em "Gráficos" você ajusta a qualidade. Este guia volta pelo botão "?" (no celular, dentro do Menu).',
      en: 'In a hurry? Recruiter Mode shows everything as text, no 3D. "Graphics" sets the quality. This guide comes back from the "?" button (inside the Menu on phones).',
    },
  },
]

export const guideLabels = {
  pt: { dialog: 'Como navegar', reopen: 'Como navegar', close: 'Fechar guia', skip: 'Pular', previous: 'Anterior', next: 'Próximo', done: 'Começar', step: 'Passo' },
  en: { dialog: 'How to navigate', reopen: 'How to navigate', close: 'Close guide', skip: 'Skip', previous: 'Previous', next: 'Next', done: 'Start', step: 'Step' },
} as const satisfies Record<Locale, Record<string, string>>

// Storage is optional: when it is blocked the guide shows (once per page) and the site carries on.
type GuideStorage = Pick<Storage, 'getItem' | 'setItem'> | undefined
let shownWithoutStorage = false
const storage = (): GuideStorage => { try { return typeof window === 'undefined' ? undefined : window.localStorage } catch { return undefined } }

export function guideAlreadySeen(read: () => GuideStorage = storage): boolean {
  try {
    const store = read()
    if (!store) return shownWithoutStorage
    return store.getItem(guideStorageKey) === 'seen'
  } catch { return shownWithoutStorage }
}

export function markGuideSeen(read: () => GuideStorage = storage) {
  shownWithoutStorage = true
  try { read()?.setItem(guideStorageKey, 'seen') } catch { /* Armazenamento é opcional. */ }
}

export function openGuide() { window.dispatchEvent(new CustomEvent(guideEvent)) }
