import type { Locale, PortfolioContent, ViewMode } from '../contracts/index.ts'
import { isViewMode, resolveLocation } from '../app/navigation.ts'

// M31 / M31b: tela de entrada como semáforo de largada — escolha inicial de modo (Recruiter vs Garagem).
// Texto, constantes de timing e persistência ficam aqui (sem DOM obrigatório) para testes unitários diretos.
export const entryStorageKey = 'drf-engineering.entry.v1'

// Timings seguros (WCAG 2.3.1: nenhuma mudança de luz/cor com período < 333 ms).
export const ENTRY_LIGHT_COUNT = 5
export const ENTRY_RED_INITIAL_DELAY_MS = 120
export const ENTRY_RED_STEP_MS = 380
export const ENTRY_LIGHT_FADE_MS = 360
export const ENTRY_LAUNCH_DURATION_MS = 980
export const ENTRY_REDUCED_LAUNCH_DURATION_MS = 880

type EntryLabels = Readonly<{
  dialogLabel: string
  kicker: string
  subtitle: string
  summaryTitle: string
  summaryHint: string
  garageTitle: string
  garageHint: string
  escHint: string
  switchHint: string
  keyboardHint: string
}>

export const entryLabels: Readonly<Record<Locale, EntryLabels>> = {
  pt: {
    dialogLabel: 'Tela de entrada — escolher modo de visualização',
    kicker: 'DRF–01 // LARGADA',
    subtitle: 'Engenharia de Dados · Escolha como iniciar a visita',
    summaryTitle: 'Ver resumo',
    summaryHint: 'Leitura direta · CV, projetos e stack',
    garageTitle: 'Explorar a garagem',
    garageHint: 'Experiência 3D interativa · 5 estações',
    escHint: 'Esc para explorar a garagem',
    switchHint: 'Troque o modo pelo topo quando quiser',
    keyboardHint: 'Esc para explorar a garagem · Troque o modo pelo topo quando quiser',
  },
  en: {
    dialogLabel: 'Entry screen — choose viewing mode',
    kicker: 'DRF–01 // START GRID',
    subtitle: 'Data Engineering · Choose how to begin your visit',
    summaryTitle: 'View summary',
    summaryHint: 'Direct reading · CV, projects & stack',
    garageTitle: 'Explore the garage',
    garageHint: 'Interactive 3D experience · 5 stations',
    escHint: 'Esc to explore the garage',
    switchHint: 'Switch modes anytime from the top',
    keyboardHint: 'Esc to explore the garage · Switch modes anytime from the top',
  },
}

type EntryStorage = Pick<Storage, 'getItem' | 'setItem'> | undefined

let chosenWithoutStorage: ViewMode | null = null

const defaultStorage = (): EntryStorage => {
  try {
    return typeof window === 'undefined' ? undefined : window.localStorage
  } catch {
    return undefined
  }
}

export function readEntryChoice(read: () => EntryStorage = defaultStorage): ViewMode | null {
  try {
    const store = read()
    if (!store) return chosenWithoutStorage
    const saved = store.getItem(entryStorageKey)
    return isViewMode(saved) ? saved : null
  } catch {
    return chosenWithoutStorage
  }
}

export function hasEntryChoice(read: () => EntryStorage = defaultStorage): boolean {
  return readEntryChoice(read) !== null
}

export function recordEntryChoice(mode: ViewMode, read: () => EntryStorage = defaultStorage): void {
  if (!isViewMode(mode)) return
  chosenWithoutStorage = mode
  try {
    read()?.setItem(entryStorageKey, mode)
  } catch {
    /* Armazenamento é opcional: sem ele a escolha vale para esta página sem falhar. */
  }
}

/**
 * URL com ?mode=recruiter ou ?mode=immersive, ou com hash de projeto válido,
 * pula a tela de entrada para preservar links do CV e testes existentes.
 */
export function urlSkipsEntryScreen(url: URL, content: PortfolioContent): boolean {
  if (isViewMode(url.searchParams.get('mode'))) return true
  const resolved = resolveLocation(url, content)
  return resolved.target.projectId !== null
}

export function shouldShowEntryScreen(
  url: URL,
  content: PortfolioContent,
  read: () => EntryStorage = defaultStorage,
): boolean {
  if (urlSkipsEntryScreen(url, content)) return false
  return !hasEntryChoice(read)
}

/** Uso exclusivo de testes unitários para isolar o fallback em memória entre casos. */
export function resetEntryMemoryForTest(): void {
  chosenWithoutStorage = null
}
