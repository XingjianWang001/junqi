// The optional rule that forces the three mines into a triangle at a headquarters.
import { describe, expect, test } from 'bun:test'
import { sq } from '../src/engine/board'
import { Observation } from '../src/engine/belief'
import { STYLES, generateLayout } from '../src/engine/layout'
import { makeRng } from '../src/engine/rng'
import { DEFAULT_RULES, FLAG, HQ_SLOTS, MINE, NTYPES, Rules, TRIANGLES, layoutErrors, layoutScenarios } from '../src/engine/rules'

const rng = makeRng(77)
const flagRule: Rules = { ...DEFAULT_RULES, triangleMines: 'flag' }
const anyRule: Rules = { ...DEFAULT_RULES, triangleMines: 'any' }
const bit = (...ts: number[]) => ts.reduce((m, t) => m | (1 << t), 0)

describe('placing', () => {
  test('the generator obeys the rule and still differs from run to run', () => {
    const seen = new Set<string>()
    for (let n = 0; n < 200; n++) {
      const l = generateLayout(rng, STYLES[n % 3], { triangle: true, steps: n % 5 === 0 ? 0 : 500 })
      expect(layoutErrors(l, flagRule)).toEqual([])
      expect(layoutErrors(l, anyRule)).toEqual([])
      seen.add(l.join())
    }
    expect(seen.size).toBe(200)
  })

  test('mines elsewhere are rejected', () => {
    const l = generateLayout(rng, 'balanced', { triangle: true })
    const hq = HQ_SLOTS.findIndex((s) => l[s] === FLAG)
    const mine = TRIANGLES[hq][0]
    const other = l.findIndex((t, s) => t !== MINE && t !== FLAG && s >= 16 && !TRIANGLES[0].includes(s) && !TRIANGLES[1].includes(s) && !HQ_SLOTS.includes(s))
    ;[l[mine], l[other]] = [l[other], l[mine]]
    expect(layoutErrors(l, DEFAULT_RULES)).toEqual([])
    expect(layoutErrors(l, flagRule).length).toBe(1)
    expect(layoutErrors(l, anyRule).length).toBe(1)
  })

  test("'any' allows the triangle round the headquarters without the flag; 'flag' does not", () => {
    const l = generateLayout(rng, 'balanced', { triangle: true })
    const [a, b] = HQ_SLOTS
    ;[l[a], l[b]] = [l[b], l[a]] // move the flag to the other headquarters, mines stay
    expect(layoutErrors(l, anyRule)).toEqual([])
    expect(layoutErrors(l, flagRule).length).toBe(1)
  })

  test('number of arrangements', () => {
    expect(layoutScenarios(DEFAULT_RULES).length).toBe(1)
    expect(layoutScenarios(flagRule).length).toBe(2)
    expect(layoutScenarios(anyRule).length).toBe(4)
  })
})

describe('what the rule tells you about the opponent', () => {
  const mine = generateLayout(rng, 'balanced', { triangle: true })
  const shared = TRIANGLES[0].find((s) => TRIANGLES[1].includes(s))!

  test('the middle back-row square is a mine from the start, and no mine sits outside the two triangles', () => {
    for (const rules of [flagRule, anyRule]) {
      const o = new Observation(0, mine, rules, 0)
      expect(o.mask[shared]).toBe(bit(MINE))
      for (let s = 0; s < 25; s++) {
        if (!TRIANGLES[0].includes(s) && !TRIANGLES[1].includes(s)) expect(o.mask[s] & bit(MINE)).toBe(0)
      }
      expect(o.scenarios.length).toBe(rules === flagRule ? 2 : 4)
    }
  })

  test("under 'flag', a triangle piece that moves gives the flag away", () => {
    const o = new Observation(0, mine, flagRule, 0)
    // enemy slots map to the top of the board; the piece above their left headquarters steps forward
    const slot = TRIANGLES[0][0]
    const id = o.enemyBase + slot
    const from = o.pos[id]
    const to = from + 5 // towards the front line; pretend the square is empty
    o.cells[to] = 0
    o.apply({ side: 1, id, from, to })
    expect(o.scenarios.length).toBe(1)
    expect(o.mask[HQ_SLOTS[1]]).toBe(bit(FLAG))
    expect(o.mask[HQ_SLOTS[0]] & bit(FLAG)).toBe(0)
    for (const s of TRIANGLES[1]) expect(o.mask[s]).toBe(bit(MINE))
    const m = o.marginals(rng, 100)
    expect(m[HQ_SLOTS[1] * NTYPES + FLAG]).toBeCloseTo(1, 5)
    expect(o.contradictions).toEqual([])
  })

  test("under 'any', the same move leaves the flag open but fixes the mines", () => {
    const o = new Observation(0, mine, anyRule, 0)
    const slot = TRIANGLES[0][0]
    const id = o.enemyBase + slot
    const from = o.pos[id]
    o.cells[from + 5] = 0
    o.apply({ side: 1, id, from, to: from + 5 })
    expect(o.scenarios.length).toBe(2)
    for (const s of TRIANGLES[1]) expect(o.mask[s]).toBe(bit(MINE))
    expect(o.mask[HQ_SLOTS[0]] & bit(FLAG)).not.toBe(0)
    expect(o.mask[HQ_SLOTS[1]] & bit(FLAG)).not.toBe(0)
  })

  test('samples follow one arrangement each and cover both', () => {
    const o = new Observation(0, mine, flagRule, 0)
    const flags = new Set<number>()
    for (const g of o.sample(60, rng)) {
      const hq = HQ_SLOTS.findIndex((s) => g[s] === FLAG)
      flags.add(hq)
      for (const s of TRIANGLES[hq]) expect(g[s]).toBe(MINE)
      expect(g.filter((t) => t === MINE).length).toBe(3)
    }
    expect(flags.size).toBe(2)
    expect(sq(0, 0)).toBe(0)
  })

  test('a report that breaks the rule is flagged', () => {
    const o = new Observation(0, mine, flagRule, 0)
    // both pieces above the two headquarters move: neither triangle can be complete
    for (const hq of [0, 1]) {
      const id = o.enemyBase + TRIANGLES[hq][0]
      const from = o.pos[id]
      o.cells[from + 5] = 0
      o.apply({ side: 1, id, from, to: from + 5 })
    }
    expect(o.contradictions).toEqual([1])
  })
})
