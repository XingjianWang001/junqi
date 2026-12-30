import { COLS, LOCAL_HQ, SLOTS, SLOT_OF } from './board'
import type { Rng } from './belief'
import {
  BOMB, COUNTS, DEFAULT_RULES, ENG, FLAG, HQ_SLOTS, JUN, LIAN, LV, Layout, MINE, NAMES, NTYPES, PAI, PIECES_PER_SIDE, SHI, SILING, TUAN, YING,
  Rules, TRIANGLES, layoutErrors, slotMask,
} from './rules'
import { VAL } from './search'

export type Style = 'attack' | 'balanced' | 'defence'
export const STYLE_NAMES: Record<Style, string> = { attack: '进攻', balanced: '均衡', defence: '防守' }

export interface Note {
  text: string
  /** Common advice that self-play could neither confirm nor refute. */
  lore?: boolean
  /** good: a strength; warn: a weakness; bad: a serious weakness */
  level: 'good' | 'warn' | 'bad'
}

const li = (r: number, c: number) => r * COLS + c
/** Local squares on a railway: front row, fifth row, and the two outer columns down to row 4. */
const onRail = (r: number, c: number) => r === 0 || r === 4 || ((c === 0 || c === 4) && r < 5)

/** Type at a local row/column, or -1 for a camp or off-board square. */
function at(layout: Layout, r: number, c: number): number {
  if (r < 0 || r > 5 || c < 0 || c > 4) return -1
  const s = SLOT_OF[li(r, c)]
  return s < 0 ? -1 : layout[s]
}

function find(layout: Layout, type: number): [number, number][] {
  const out: [number, number][] = []
  layout.forEach((t, s) => {
    if (t === type) out.push([(SLOTS[s] / COLS) | 0, SLOTS[s] % COLS])
  })
  return out
}

/**
 * The setup principles the scorer applies, one entry per term.
 * `basis` says what the principle rests on:
 *   rule  - follows from the rules alone
 *   board - follows from the shape of the two-player board
 *   lore  - common advice, much of it written for the four-player game
 * `checked` is true when scripts/layout-study.ts found the term to raise the
 * win rate with the other terms held fixed (4000 self-play games, z >= 2).
 * A lore term that is not checked is shown to the player as hearsay, and a
 * term the study finds to work the wrong way round is removed: that happened
 * to "keep the commander out of the front corners".
 * Before adding a term, check the premise on this board (tests/layout.test.ts
 * holds the facts the board terms rely on) and run the study again.
 */
export const TERMS = {
  flagGuard: { what: '军旗三面的地雷和大子', basis: 'board', checked: true },
  flagAbove: { what: '军旗正上方不放小子', basis: 'board', checked: true },
  otherHQ: { what: '另一个大本营放小子', basis: 'rule', checked: false },
  bigApart: { what: '司令和军长不相邻', basis: 'lore', checked: false },
  bigForward: { what: '司令和军长靠前', basis: 'lore', checked: false },
  bigRail: { what: '司令和军长在铁路上', basis: 'lore', checked: false },
  bombRows: { what: '炸弹放第二到第四排', basis: 'lore', checked: false },
  engCrossing: { what: '工兵不放第一排过界位置', basis: 'board', checked: false },
  engRail: { what: '工兵放在铁路上', basis: 'board', checked: false },
  engSheltered: { what: '工兵放第一排第二、四列', basis: 'board', checked: false },
  engBack: { what: '后方留一个工兵', basis: 'lore', checked: false },
  frontRow: { what: '第一排有两三个团长以上的子', basis: 'lore', checked: false },
  mineTrap: { what: '大子不压在地雷后面', basis: 'board', checked: true },
  mineCorner: { what: '地雷放第五排两角', basis: 'lore', checked: true },
  backSmall: { what: '后两排放小子', basis: 'rule', checked: true },
  balance: { what: '左右两侧大子均衡', basis: 'lore', checked: false },
} as const
export type TermId = keyof typeof TERMS

/** The three front-row squares that face a crossing of the front line (local columns 0, 2, 4). */
export const isCrossing = (r: number, c: number): boolean => r === 0 && c % 2 === 0

/** Scores a legal layout against the setup principles in TERMS and explains the result. */
export function analyze(layout: Layout, style: Style = 'balanced'): { score: number; notes: Note[]; terms: Record<TermId, number> } {
  const notes: Note[] = []
  const terms = Object.fromEntries(Object.keys(TERMS).map((k) => [k, 0])) as Record<TermId, number>
  let score = 0
  const add = (term: TermId, pts: number, text?: string, level: Note['level'] = pts > 0 ? 'good' : 'warn') => {
    score += pts
    terms[term] += pts
    if (text) {
      const t = TERMS[term]
      notes.push(t.basis === 'lore' && !t.checked ? { text, level, lore: true } : { text, level })
    }
  }

  // Flag protection: a headquarters square has exactly three neighbours.
  const [[fr, fc]] = find(layout, FLAG)
  const guards = [at(layout, fr - 1, fc), at(layout, fr, fc - 1), at(layout, fr, fc + 1)]
  // A back-row corner beside the flag can only be entered from the square above it,
  // so a mine there closes that side as surely as a mine in the corner itself.
  const corner = fc === 1 ? 0 : 4
  const cornerSealed = guards[fc === 1 ? 1 : 2] !== MINE && at(layout, 4, corner) === MINE
  const mines = guards.filter((t) => t === MINE).length + (cornerSealed ? 1 : 0)
  const strong = guards.filter((t, i) => (t === BOMB || t >= TUAN) && !(cornerSealed && i === (fc === 1 ? 1 : 2))).length
  if (mines === 3) add('flagGuard', W.guard3, cornerSealed ? '地雷把军旗三面都封住了（包角雷）' : '三角雷护旗，最稳的防守')
  else if (mines === 2 && strong === 1) add('flagGuard', W.guard2Strong, '两雷加一个大子或炸弹护旗，不怕工兵连挖')
  else if (mines === 2) add('flagGuard', W.guard2, '军旗旁有两颗雷，第三面较弱')
  else if (mines === 1) add('flagGuard', W.guard1, '军旗旁只有一颗地雷，容易被直接冲旗', 'warn')
  else add('flagGuard', W.guard0, '军旗周围没有地雷保护', 'bad')
  const above = guards[0]
  if (above !== MINE && above !== BOMB && above < LV) add('flagAbove', W.flagAbove, '军旗正上方的子太小，挡不住进攻', 'bad')

  // The other headquarters square: whatever sits there can never move.
  const other = at(layout, 5, fc === 1 ? 3 : 1)
  if (other === PAI || other === LIAN) add('otherHQ', 10)
  else if (other === YING) add('otherHQ', 3)
  else if (other === MINE) add('otherHQ', -4)
  else if (other === BOMB) add('otherHQ', -25, '炸弹放在大本营里永远动不了', 'bad')
  else if (other === ENG) add('otherHQ', -18, '工兵放在大本营里永远动不了', 'bad')
  else if (other >= TUAN) add('otherHQ', -6 * (other - YING), `${NAMES[other]}放在大本营里永远动不了`, 'bad')

  // Commander and general
  const [[sr, sc]] = find(layout, SILING)
  const [[jr, jc]] = find(layout, JUN)
  if (Math.abs(sr - jr) + Math.abs(sc - jc) === 1) add('bigApart', W.bigApart, '司令和军长相邻，一次试探加一颗炸弹就能重创你')
  for (const [r, c, name] of [[sr, sc, '司令'], [jr, jc, '军长']] as [number, number, string][]) {
    if (style === 'defence') add('bigForward', r >= 1 && r <= 3 ? W.bigForward : r === 0 ? 0 : -W.bigForward)
    else add('bigForward', r <= 2 ? W.bigForward : r === 3 ? 0 : -W.bigForward, r >= 4 ? `${name}放得太靠后，出动慢` : undefined)
    if (!onRail(r, c)) add('bigRail', W.bigRail)
  }

  // Bombs
  for (const [r, c] of find(layout, BOMB)) {
    if (r >= 1 && r <= 3) add('bombRows', W.bombMid)
    else if (r === 5) add('bombRows', -W.bombMid, '炸弹放在最后一排，出动太慢')
    if (style === 'defence' && Math.abs(r - fr) + Math.abs(c - fc) <= 2) score += 6
  }

  // Engineers. At the start every crossing is blocked by the enemy front row,
  // which can hold neither mines nor bombs, so an engineer on a crossing
  // square can do nothing useful and falls to whatever attacks it.
  const engs = find(layout, ENG)
  let engOffRail = 0
  for (const [r, c] of engs) {
    if (r === 5) continue
    if (isCrossing(r, c)) add('engCrossing', W.engCrossing, '工兵放在第一排的过界位置：开局飞不出去，对方一碰就白丢', 'bad')
    else if (r === 0) add('engSheltered', W.engSheltered)
    else if (onRail(r, c)) add('engRail', W.engRail)
    else {
      engOffRail++
      add('engRail', -W.engRail)
    }
  }
  if (engOffRail > 1) notes.push({ text: '多个工兵不在铁路上，通道打开后也飞不出去', level: 'warn' })
  if (!engs.some(([r]) => r >= 3)) add('engBack', W.engBack, '后方没留工兵，残局挖雷会缺人')

  // Front row
  let frontBig = 0
  for (let c = 0; c < 5; c++) if (at(layout, 0, c) >= TUAN) frontBig++
  if (frontBig >= 2 && frontBig <= 3) add('frontRow', W.frontRow)
  else if (frontBig <= 1) add('frontRow', -W.frontRow, '第一排太弱，开局会被对方压着打')
  else if (frontBig === 5) add('frontRow', -W.frontRow / 2, '大子全压在第一排，后方空虚')

  // Mines
  for (const [r, c] of find(layout, MINE)) {
    if (r === 4 && at(layout, 5, c) >= LV) add('mineTrap', W.mineTrap, '大子压在地雷后面出不来')
    if (r === 4 && (c === 0 || c === 4)) add('mineCorner', W.mineCorner, '第五排角上有雷，挡住对方沿边线铁路冲进来')
  }

  // The back two rows. Mines may stand nowhere else, so any piece there that
  // has not moved may be one, and the engine holds such pieces still to keep
  // the enemy guessing (leakCost in ai.ts). What stands there sits out the
  // opening: the term counts the value kept out of the fight that way, a bomb
  // at the value of the 军长 it is kept to take. The other headquarters square
  // never moves and has its own term.
  let held = 0
  const idle: string[] = []
  layout.forEach((t, s) => {
    if (SLOTS[s] < 4 * COLS || t === MINE || t === FLAG || LOCAL_HQ.includes(SLOTS[s])) return
    held += t === BOMB ? VAL[JUN] : VAL[t]
    // a bomb in the last row already has its own warning
    if (t >= SHI || (t === BOMB && SLOTS[s] < 5 * COLS)) idle.push(NAMES[t])
  })
  add('backSmall', (W.backSmall * held) / 100, idle.length ? `${[...new Set(idle)].join('、')}放在后两排：这里的子不动才能掩护地雷，开局用不上` : undefined)

  // Left/right balance of the pieces that do the fighting
  let left = 0, right = 0, frontVal = 0, midVal = 0
  layout.forEach((t, s) => {
    if (t < TUAN) return
    const r = (SLOTS[s] / COLS) | 0, c = SLOTS[s] % COLS
    if (c <= 1) left += VAL[t]
    else if (c >= 3) right += VAL[t]
    if (r <= 1) frontVal += VAL[t]
    else if (r <= 4) midVal += VAL[t]
  })
  const lean = Math.abs(left - right) / (left + right + 1)
  if (lean > 0.6) add('balance', style === 'attack' ? -W.balance / 2 : -W.balance, '大子都在一侧，另一侧容易被打穿')
  else if (lean < 0.3 && style === 'balanced') add('balance', W.balance / 2)

  if (style === 'attack') score += frontVal * 0.03
  if (style === 'defence') score += midVal * 0.03

  return { score, notes, terms }
}

/** Weights of the scoring terms. */
export const W = {
  guard3: 30, guard2Strong: 30, guard2: 20, guard1: 2, guard0: -28, flagAbove: -12,
  bigApart: -15, bigForward: 6, bigRail: -3,
  bombMid: 6,
  engCrossing: -40, engSheltered: 2, engRail: 4, engBack: -5,
  frontRow: 8, mineTrap: -6, mineCorner: 8, balance: 12,
  backSmall: -4,
}

function shuffle<T>(a: T[], rng: Rng): T[] {
  for (let i = a.length - 1; i > 0; i--) {
    const j = (rng() * (i + 1)) | 0
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

/** A uniformly random layout that obeys the placement rules. */
export function randomLayout(rng: Rng): Layout {
  const layout: Layout = new Array(PIECES_PER_SIDE).fill(-1)
  const place = (type: number, count: number) => {
    const free = shuffle(layout.map((t, s) => (t < 0 && slotMask(s) & (1 << type) ? s : -1)).filter((s) => s >= 0), rng)
    for (let k = 0; k < count; k++) layout[free[k]] = type
  }
  place(FLAG, 1)
  place(MINE, COUNTS[MINE])
  place(BOMB, COUNTS[BOMB])
  const rest: number[] = []
  for (let t = ENG; t < NTYPES; t++) for (let k = 0; k < COUNTS[t]; k++) rest.push(t)
  shuffle(rest, rng)
  for (let s = 0; s < PIECES_PER_SIDE; s++) if (layout[s] < 0) layout[s] = rest.pop()!
  return layout
}

/** Types the generator may put on a slot: the placement rules, minus engineers on crossing squares. */
function generatorMask(slot: number): number {
  const m = slotMask(slot)
  return isCrossing((SLOTS[slot] / COLS) | 0, SLOTS[slot] % COLS) ? m & ~(1 << ENG) : m
}

export interface GenerateOptions {
  /** Swap attempts; 0 gives a random legal layout. */
  steps?: number
  /** Apply the generator's own exclusions. Off only for scripts/layout-study.ts, which needs the bad cases too. */
  strict?: boolean
  /** Obey the house rule that the three mines surround the flag (legal under both forms of that rule). */
  triangle?: boolean
}

/**
 * Builds a layout by starting from a random one and repeatedly swapping two
 * pieces, keeping swaps that score better (and, early on, some that do not).
 * `taste` adds a random preference so that no two results are alike.
 */
export function generateLayout(rng: Rng, style: Style = 'balanced', opts: GenerateOptions = {}): Layout {
  const { steps = 500, strict = true, triangle = false } = opts
  const layout = randomLayout(rng)
  const allowed = strict ? generatorMask : slotMask
  const locked = new Uint8Array(PIECES_PER_SIDE)
  if (triangle) {
    const hq = HQ_SLOTS.findIndex((s) => layout[s] === FLAG)
    locked[HQ_SLOTS[hq]] = 1
    for (const s of TRIANGLES[hq]) {
      locked[s] = 1
      if (layout[s] === MINE) continue
      const from = layout.findIndex((t, i) => t === MINE && !TRIANGLES[hq].includes(i))
      ;[layout[s], layout[from]] = [layout[from], layout[s]]
    }
  }
  if (strict) {
    // move any engineer off a crossing square by swapping with a fighting piece elsewhere
    for (let a = 0; a < PIECES_PER_SIDE; a++) {
      if (allowed(a) & (1 << layout[a])) continue
      const spots = layout.map((t, b) => (t > ENG && allowed(b) & (1 << ENG) ? b : -1)).filter((b) => b >= 0)
      const b = spots[(rng() * spots.length) | 0]
      ;[layout[a], layout[b]] = [layout[b], layout[a]]
    }
  }
  const taste = Float32Array.from({ length: PIECES_PER_SIDE * NTYPES }, () => rng() * 5)
  const total = (l: Layout) => {
    let s = analyze(l, style).score
    for (let i = 0; i < PIECES_PER_SIDE; i++) s += taste[i * NTYPES + l[i]]
    return s
  }
  let cur = total(layout)
  for (let n = 0; n < steps; n++) {
    const a = (rng() * PIECES_PER_SIDE) | 0, b = (rng() * PIECES_PER_SIDE) | 0
    const ta = layout[a], tb = layout[b]
    if (ta === tb || locked[a] || locked[b]) continue
    if (!(allowed(a) & (1 << tb)) || !(allowed(b) & (1 << ta))) continue
    layout[a] = tb
    layout[b] = ta
    const next = total(layout)
    const temp = 6 * (1 - n / steps) + 0.3
    if (next >= cur || rng() < Math.exp((next - cur) / temp)) cur = next
    else {
      layout[a] = ta
      layout[b] = tb
    }
  }
  return layout
}

export function mirror(layout: Layout): Layout {
  const out: Layout = new Array(PIECES_PER_SIDE)
  SLOTS.forEach((l, s) => {
    const r = (l / COLS) | 0, c = l % COLS
    out[SLOT_OF[li(r, 4 - c)]] = layout[s]
  })
  return out
}

/** Advice for a layout the player built: rule violations first, then weaknesses and strengths. */
export function review(layout: Layout, rules: Rules = DEFAULT_RULES): Note[] {
  const errs = layoutErrors(layout, rules)
  if (errs.length) return errs.map((text) => ({ text, level: 'bad' as const }))
  const { notes } = analyze(layout)
  const rank = { bad: 0, warn: 1, good: 2 }
  return notes.sort((a, b) => rank[a.level] - rank[b.level])
}

export const STYLES: Style[] = ['attack', 'balanced', 'defence']
export { LOCAL_HQ, SHI }
