import { describe, expect, test } from 'bun:test'
import { LEVELS, chooseMove } from '../src/engine/ai'
import { Observation } from '../src/engine/belief'
import { explain } from '../src/engine/explain'
import { Game } from '../src/engine/game'
import { STYLES, generateLayout, mirror, randomLayout, review } from '../src/engine/layout'
import { makeRng } from '../src/engine/rng'
import { slotRow } from '../src/engine/board'
import { DEFAULT_RULES, SHI, layoutErrors } from '../src/engine/rules'
import { listMoves } from '../src/engine/world'

describe('layouts', () => {
  test('random and generated layouts always obey the placement rules', () => {
    const rng = makeRng(42)
    for (let i = 0; i < 150; i++) {
      expect(layoutErrors(randomLayout(rng))).toEqual([])
      const l = generateLayout(rng, STYLES[i % 3], { steps: 200 })
      expect(layoutErrors(l)).toEqual([])
      expect(layoutErrors(mirror(l))).toEqual([])
    }
  })
  test('generated layouts keep the flag guarded and differ from each other', () => {
    const rng = makeRng(7)
    const seen = new Set<string>()
    for (let i = 0; i < 30; i++) {
      const l = generateLayout(rng, 'balanced')
      seen.add(l.join(','))
      expect(review(l).some((n) => n.text.includes('没有地雷保护'))).toBe(false)
    }
    expect(seen.size).toBe(30)
  })
  test('review reports rule violations first', () => {
    const l = generateLayout(makeRng(3))
    l[0] = l[1]
    expect(review(l).every((n) => n.level === 'bad')).toBe(true)
  })
})

describe('move choice', () => {
  test('every level returns a legal move with ranked alternatives and a reason', () => {
    const rng = makeRng(5)
    const layouts = [generateLayout(rng), generateLayout(rng)]
    const game = new Game(layouts[0], layouts[1], DEFAULT_RULES, 0)
    const obs = new Observation(0, layouts[0], DEFAULT_RULES, 0)
    for (const level of ['novice', 'normal', 'master']) {
      const legal = game.legalMoves()
      const c = chooseMove(obs, { ...LEVELS[level], timeMs: 200 }, rng, { legal })
      expect(legal).toContain(c.move)
      expect(c.ranked.length).toBe(legal.length)
      expect(c.depth).toBeGreaterThanOrEqual(1)
      const marg = obs.marginals(rng, 100)
      expect(explain(obs, marg, c.ranked[0]).length).toBeGreaterThan(3)
    }
    expect(listMoves(obs.ownWorld(), 0).length).toBe(game.legalMoves().length)
  })

  test('charges a big piece for showing itself and a back piece for giving away the mines', () => {
    const layout = generateLayout(makeRng(5))
    const obs = new Observation(0, layout, DEFAULT_RULES, 0)
    const cfg = { worlds: 6, depth: 1, timeMs: 1e9, noise: 0, inference: 'full' as const, bombRisk: 0 }
    // the same seed gives the same guesses and the same search, so only the charges differ
    const scores = (extra: object) => {
      const c = chooseMove(obs, { ...cfg, ...extra }, makeRng(77))
      return new Map(c.ranked.map((r) => [r.move, r]))
    }
    const plain = scores({ exposeCost: 0, leakCost: 0 })
    const shy = scores({ exposeCost: 1, leakCost: 0 })
    const tight = scores({ exposeCost: 0, leakCost: 1000 })
    let bigAttacks = 0, backMoves = 0
    for (const [move, base] of plain) {
      const id = obs.cells[move >> 6] - 1
      const attack = obs.cells[move & 63] !== 0
      const big = obs.type[id] >= SHI
      const paid = base.score - shy.get(move)!.score
      if (attack && big && base.odds![0] > 0) {
        expect(paid).toBeGreaterThan(0)
        bigAttacks++
      } else expect(paid).toBeCloseTo(0, 6)
      // four of the ten back squares hold the mines and the flag: 4/9 - 4/10 for the first of the other six to leave
      const back = slotRow(id) >= 4
      expect(base.score - tight.get(move)!.score).toBeCloseTo(back ? 1000 * (4 / 9 - 4 / 10) : 0, 6)
      if (back) backMoves++
    }
    expect(bigAttacks).toBeGreaterThan(0)
    expect(backMoves).toBeGreaterThan(0)
  })

  test('takes a flag that is known and open', () => {
    const rng = makeRng(9)
    const layouts = [generateLayout(rng), generateLayout(rng)]
    const game = new Game(layouts[0], layouts[1], DEFAULT_RULES, 0)
    const obs = new Observation(0, layouts[0], DEFAULT_RULES, 0)
    // put one of my pieces next to the enemy flag and tell the observation where the flag is
    const w = game.world
    const flagId = [...w.type].findIndex((t, id) => t === 0 && id >= 25)
    const flag = w.pos[flagId]
    const beside = flag + 5 // the square in front of the enemy headquarters
    const victim = w.cells[beside] - 1
    const mover = [...w.type].findIndex((t, id) => id < 25 && t >= 4)
    for (const o of [w, obs]) {
      o.pos[victim] = -1
      o.cells[o.pos[mover]] = 0
      o.cells[beside] = mover + 1
      o.pos[mover] = beside
    }
    obs.mask.fill(0xfff & ~1)
    obs.mask[flagId - 25] = 1
    obs.enemyFlag = flag
    obs.settle()
    const c = chooseMove(obs, { ...LEVELS.normal, noise: 0 }, rng)
    expect(c.move).toBe((beside << 6) | flag)
  })
})
