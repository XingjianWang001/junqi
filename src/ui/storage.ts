import type { GameEvent } from '../engine/game'
import type { Layout, Rules } from '../engine/rules'
import type { Level } from './settings'

/** A human-versus-computer game in progress: enough to replay it move by move. */
export interface PlaySave {
  layout: Layout
  aiLayout: Layout
  rules: Rules
  first: number
  level: Level
  moves: number[]
  marks: Record<number, number>
}

/** An adviser session: my layout plus everything entered so far. */
export interface AdvisorSave {
  layout: Layout
  rules: Rules
  first: number
  events: GameEvent[]
  marks: Record<number, number>
  ended?: 'win' | 'lose'
}

export interface Favorite {
  name: string
  layout: Layout
}

function read<T>(key: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null')
  } catch {
    return null // a damaged save is treated as no save
  }
}
const write = (key: string, value: unknown) => localStorage.setItem(key, JSON.stringify(value))

const PLAY = 'junqi.play.v1', ADVISOR = 'junqi.advisor.v1', FAVORITES = 'junqi.layouts.v1'

export const loadPlay = () => read<PlaySave>(PLAY)
export const savePlay = (s: PlaySave) => write(PLAY, s)
export const clearPlay = () => localStorage.removeItem(PLAY)

export const loadAdvisor = () => read<AdvisorSave>(ADVISOR)
export const saveAdvisor = (s: AdvisorSave) => write(ADVISOR, s)
export const clearAdvisor = () => localStorage.removeItem(ADVISOR)

export const loadFavorites = () => read<Favorite[]>(FAVORITES) ?? []
export const saveFavorites = (list: Favorite[]) => write(FAVORITES, list)
