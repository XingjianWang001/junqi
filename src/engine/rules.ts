import { COLS, LOCAL_HQ, SLOTS, SLOT_OF, slotRow } from './board'

// Piece types. Ranks 3..11 fight by number; 0..2 are special.
export const FLAG = 0
export const MINE = 1
export const BOMB = 2
export const ENG = 3 // 工兵
export const PAI = 4 // 排长
export const LIAN = 5 // 连长
export const YING = 6 // 营长
export const TUAN = 7 // 团长
export const LV = 8 // 旅长
export const SHI = 9 // 师长
export const JUN = 10 // 军长
export const SILING = 11 // 司令
export const NTYPES = 12

export const NAMES = ['军旗', '地雷', '炸弹', '工兵', '排长', '连长', '营长', '团长', '旅长', '师长', '军长', '司令']
export const SHORT = ['旗', '雷', '炸', '兵', '排', '连', '营', '团', '旅', '师', '军', '司']
export const COUNTS = [1, 3, 2, 3, 3, 3, 2, 2, 2, 2, 1, 1]
export const PIECES_PER_SIDE = 25
export const ALL_MASK = (1 << NTYPES) - 1

export interface Rules {
  /** When a 司令 dies, that side's 军旗 square is shown to the opponent. */
  revealFlagOnCommanderDeath: boolean
  /** 炸弹 hitting a 地雷 removes both. If false the bomb dies and the mine stays. */
  bombDestroysMine: boolean
  /** A non-engineer hitting a 地雷 removes both. If false only the attacker dies. */
  mineExplodes: boolean
  /** The 军旗 can only be taken after all three of that side's 地雷 are gone. */
  flagNeedsMinesCleared: boolean
  /** Plies (both sides counted) without any battle before the game is drawn. */
  drawPlies: number
  /**
   * House rule that forces the three mines into a triangle (the square above
   * a headquarters and the two beside it). 'flag': around the headquarters
   * holding the flag; 'any': around either headquarters.
   */
  triangleMines: 'off' | 'flag' | 'any'
}

export const DEFAULT_RULES: Rules = {
  revealFlagOnCommanderDeath: true,
  bombDestroysMine: true,
  mineExplodes: false,
  flagNeedsMinesCleared: false,
  drawPlies: 70,
  triangleMines: 'off',
}

export const WIN = 0 // attacker survives, defender removed
export const LOSE = 1 // attacker removed, defender stays
export const BOTH = 2 // both removed
export type BattleResult = 0 | 1 | 2

/**
 * Outcome of `att` moving onto `def`.
 * `flagOpen` says whether the defender's flag may be taken (always true unless
 * the flagNeedsMinesCleared rule is on and mines remain).
 */
export function resolve(att: number, def: number, rules: Rules, flagOpen = true): BattleResult {
  if (def === FLAG) return flagOpen ? WIN : LOSE
  if (def === MINE) {
    if (att === ENG) return WIN
    if (att === BOMB) return rules.bombDestroysMine ? BOTH : LOSE
    return rules.mineExplodes ? BOTH : LOSE
  }
  if (att === BOMB || def === BOMB) return BOTH
  if (att > def) return WIN
  if (att < def) return LOSE
  return BOTH
}

export const canMoveType = (t: number): boolean => t !== FLAG && t !== MINE

/** A layout gives the piece type on each of the 25 starting slots (see board.SLOTS). */
export type Layout = number[]

/** Bitmask of the types the layout rules allow on a slot. */
export function slotMask(slot: number): number {
  let m = ALL_MASK
  const row = slotRow(slot)
  if (row === 0) m &= ~(1 << BOMB)
  if (row < 4) m &= ~(1 << MINE)
  if (!LOCAL_HQ.includes(SLOTS[slot])) m &= ~(1 << FLAG)
  return m
}

/** Slots of the two headquarters squares (left, right). */
export const HQ_SLOTS = LOCAL_HQ.map((hq) => SLOT_OF[hq])
/** For each headquarters: the slots above it and on either side. The two triangles share the middle back-row square. */
export const TRIANGLES = LOCAL_HQ.map((hq) => [hq - COLS, hq - 1, hq + 1].map((l) => SLOT_OF[l]))

/**
 * Every arrangement of the enemy's mines and flag that the rules allow, each
 * as a mask per slot. Without the triangle rule there is one: the plain
 * placement rules.
 */
export function layoutScenarios(rules: Rules): Uint16Array[] {
  const base = Uint16Array.from({ length: PIECES_PER_SIDE }, (_, s) => slotMask(s))
  if (rules.triangleMines === 'off') return [base]
  const out: Uint16Array[] = []
  for (const tri of [0, 1]) {
    for (const flag of [0, 1]) {
      if (rules.triangleMines === 'flag' && tri !== flag) continue
      const m = base.slice()
      for (let s = 0; s < PIECES_PER_SIDE; s++) m[s] &= TRIANGLES[tri].includes(s) ? 1 << MINE : ~(1 << MINE)
      m[HQ_SLOTS[flag]] &= 1 << FLAG
      m[HQ_SLOTS[1 - flag]] &= ~(1 << FLAG)
      out.push(m)
    }
  }
  return out
}

/** Returns a list of problems; empty when the layout is legal. */
export function layoutErrors(layout: Layout, rules: Rules = DEFAULT_RULES): string[] {
  const errs: string[] = []
  if (layout.length !== PIECES_PER_SIDE) return ['棋子数量不是 25']
  const counts = new Array(NTYPES).fill(0)
  layout.forEach((t, slot) => {
    counts[t]++
    if (!(slotMask(slot) & (1 << t))) {
      if (t === BOMB) errs.push('炸弹不能放在第一排')
      else if (t === MINE) errs.push('地雷只能放在最后两排')
      else if (t === FLAG) errs.push('军旗只能放在大本营')
    }
  })
  for (let t = 0; t < NTYPES; t++) {
    if (counts[t] !== COUNTS[t]) errs.push(`${NAMES[t]}数量应为 ${COUNTS[t]}，现在是 ${counts[t]}`)
  }
  if (errs.length === 0 && rules.triangleMines !== 'off') {
    const around = (hq: number) => TRIANGLES[hq].every((s) => layout[s] === MINE)
    const flagHq = HQ_SLOTS.findIndex((s) => layout[s] === FLAG)
    if (rules.triangleMines === 'flag' && !around(flagHq)) errs.push('本局规则：军旗的正上方和左右两格必须是三颗地雷')
    if (rules.triangleMines === 'any' && !around(0) && !around(1)) errs.push('本局规则：必须有一个大本营的正上方和左右两格是三颗地雷')
  }
  return [...new Set(errs)]
}
