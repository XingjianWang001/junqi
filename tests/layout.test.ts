// Facts about the two-player board that the layout principles rely on.
// If one of these stops holding, the principle built on it is wrong.
import { describe, expect, test } from 'bun:test'
import { ADJ, COLS, SLOTS, sq } from '../src/engine/board'
import { Game } from '../src/engine/game'
import { STYLES, analyze, generateLayout, isCrossing, review } from '../src/engine/layout'
import { makeRng } from '../src/engine/rng'
import { BOMB, DEFAULT_RULES, ENG, MINE, PAI, SHI, slotMask } from '../src/engine/rules'

const rng = makeRng(2026)
const frontRow = (side: number) => (side === 0 ? 6 : 5)

describe('what the opening position allows', () => {
  test('no first move gets past the enemy front row, even for an engineer', () => {
    for (let n = 0; n < 40; n++) {
      for (const first of [0, 1]) {
        const g = new Game(generateLayout(rng, 'balanced', { steps: 0, strict: false }), generateLayout(rng, 'balanced', { steps: 0, strict: false }), DEFAULT_RULES, first)
        for (const m of g.legalMoves()) {
          const to = m & 63, row = (to / COLS) | 0
          if (first === 0) expect(row).toBeGreaterThanOrEqual(5)
          else expect(row).toBeLessThanOrEqual(6)
        }
      }
    }
  })

  test('only front-row columns 0, 2 and 4 can be attacked on the first move', () => {
    const g = new Game(generateLayout(rng), generateLayout(rng), DEFAULT_RULES, 1)
    const hit = new Set(g.legalMoves().filter((m) => g.world.cells[m & 63] !== 0).map((m) => m & 63))
    expect([...hit].sort((a, b) => a - b)).toEqual([sq(6, 0), sq(6, 2), sq(6, 4)])
  })

  test('the front row never holds a mine or a bomb, so an engineer gains nothing by hitting it', () => {
    for (let n = 0; n < 100; n++) {
      const l = generateLayout(rng, STYLES[n % 3], { steps: 0, strict: false })
      l.forEach((t, slot) => {
        if (SLOTS[slot] < COLS) expect(t === MINE || t === BOMB).toBe(false)
      })
    }
    expect(frontRow(0)).toBe(6)
  })
})

describe('flag protection', () => {
  test('a back-row corner beside the flag has one way in, so a mine above it seals that side', () => {
    for (const hq of [sq(11, 1), sq(11, 3)]) {
      const corner = hq === sq(11, 1) ? sq(11, 0) : sq(11, 4)
      expect(ADJ[corner].slice().sort((a, b) => a - b)).toEqual([corner - 5, hq].sort((a, b) => a - b))
    }
    // flag at local (5,3); mines above it, on its left, and above the right-hand corner
    const X = -1
    const grid = [
      [9, 4, 5, 4, 9],
      [8, X, 5, X, 2],
      [2, 6, X, 7, 8],
      [10, X, 3, X, 5],
      [11, 3, 6, 1, 1],
      [7, 4, 1, 0, 3],
    ]
    const notes = analyze(grid.flat().filter((t) => t !== X)).notes
    expect(notes.some((n) => n.text.includes('包角雷'))).toBe(true)
    expect(notes.some((n) => n.text.includes('较弱'))).toBe(false)
  })
})

describe('generator exclusions', () => {
  test('never puts an engineer on a front-row crossing square', () => {
    for (let n = 0; n < 600; n++) {
      const l = generateLayout(rng, STYLES[n % 3], { steps: n % 4 === 0 ? 0 : 500 })
      l.forEach((t, slot) => {
        if (t === ENG) expect(isCrossing((SLOTS[slot] / COLS) | 0, SLOTS[slot] % COLS)).toBe(false)
      })
    }
  })

  test('the layout check calls out an engineer on a crossing square', () => {
    const l = generateLayout(rng)
    const eng = l.indexOf(ENG)
    ;[l[0], l[eng]] = [l[eng], l[0]]
    const notes = review(l)
    expect(notes.some((n) => n.level === 'bad' && n.text.includes('过界位置'))).toBe(true)
    expect(analyze(l).terms.engCrossing).toBeLessThan(0)
  })

  test('hearsay advice is labelled as such', () => {
    let lore = 0
    for (let n = 0; n < 200; n++) {
      for (const note of analyze(generateLayout(rng, 'balanced', { steps: 0, strict: false })).notes) {
        if (note.lore) lore++
        if (note.text.includes('三角雷') || note.text.includes('过界位置')) expect(note.lore).toBeUndefined()
      }
    }
    expect(lore).toBeGreaterThan(0)
  })
})

describe('the back two rows', () => {
  test('mines may stand nowhere else, so an unmoved piece there may be one', () => {
    SLOTS.forEach((local, slot) => expect((slotMask(slot) & (1 << MINE)) !== 0).toBe(local >= 4 * COLS))
  })

  test('a 师长 there costs more than a 排长 there, and the layout check says so', () => {
    // local rows, front first; X marks a camp
    const X = -1
    const grid = [
      [9, 4, 7, 5, 8],
      [8, X, 5, X, 2],
      [2, 6, X, 7, 3],
      [10, X, 4, X, 11],
      [5, 3, 6, 1, 1],
      [9, 4, 1, 0, 3],
    ]
    const heavy = grid.flat().filter((t) => t !== X)
    const light = heavy.slice()
    const a = light.indexOf(PAI), b = light.lastIndexOf(SHI)
    ;[light[a], light[b]] = [light[b], light[a]]
    expect(analyze(light).terms.backSmall).toBeGreaterThan(analyze(heavy).terms.backSmall)
    expect(review(heavy).some((n) => n.level === 'warn' && n.text.includes('师长放在后两排'))).toBe(true)
    expect(review(light).some((n) => n.text.includes('放在后两排'))).toBe(false)
  })
})
