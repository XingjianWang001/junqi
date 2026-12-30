import { DEFAULT_RULES, Rules } from '../engine/rules'

export type Level = 'novice' | 'normal' | 'master'
export type First = 'me' | 'ai' | 'random'
export interface Settings {
  rules: Rules
  level: Level
  first: First
  /** Adviser mode: who moves first in the real game. */
  advFirst: 'me' | 'opp'
  /** Adviser mode: thinking time per hint in milliseconds. */
  thinkMs: number
}

const KEY = 'junqi.settings.v1'
export const LEVEL_NAMES: Record<Level, string> = { novice: '新手', normal: '普通', master: '高手' }

export function loadSettings(): Settings {
  const base: Settings = { rules: DEFAULT_RULES, level: 'normal', first: 'me', advFirst: 'me', thinkMs: 2000 }
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null')
    if (saved) return { ...base, ...saved, rules: { ...DEFAULT_RULES, ...saved.rules } }
  } catch {
    // unreadable settings fall back to the defaults
  }
  return base
}

export function saveSettings(s: Settings) {
  localStorage.setItem(KEY, JSON.stringify(s))
}
