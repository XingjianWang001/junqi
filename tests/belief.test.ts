import { describe, expect, test } from 'bun:test'
import { sq } from '../src/engine/board'
import { Observation, findAssignment, tighten } from '../src/engine/belief'
import { explain } from '../src/engine/explain'
import { Game } from '../src/engine/game'
import {
  BOMB, BOTH, COUNTS, DEFAULT_RULES, ENG, FLAG, JUN, LOSE, LV, MINE, NTYPES, SHI, SILING, TUAN, WIN, slotMask,
} from '../src/engine/rules'
import { SAMPLE_LAYOUT } from './rules.test'

const bit = (...ts: number[]) => ts.reduce((m, t) => m | (1 << t), 0)
function rng(seed = 1) {
  let s = seed >>> 0
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296)
}
const obs = (rules = DEFAULT_RULES) => new Observation(0, SAMPLE_LAYOUT, rules, 0)
const slotAt = (o: Observation, square: number) => o.cells[square] - 1 - o.enemyBase

describe('assignment', () => {
  test('layout masks admit an assignment', () => {
    const mask = Uint16Array.from({ length: 25 }, (_, s) => slotMask(s))
    expect(findAssignment(mask)).not.toBeNull()
  })
  test('counts are conserved: once both bombs are known nobody else is a bomb', () => {
    const mask = Uint16Array.from({ length: 25 }, (_, s) => slotMask(s))
    mask[5] = bit(BOMB)
    mask[6] = bit(BOMB)
    expect(tighten(mask)).toBe(true)
    for (let s = 0; s < 25; s++) if (s !== 5 && s !== 6) expect(mask[s] & bit(BOMB)).toBe(0)
  })
  test('three claimed bombs are impossible', () => {
    const mask = Uint16Array.from({ length: 25 }, (_, s) => slotMask(s))
    mask[5] = mask[6] = mask[7] = bit(BOMB)
    expect(tighten(mask)).toBe(false)
  })
})

describe('inference from events', () => {
  test('a piece that moves is neither a mine nor the flag', () => {
    const o = obs()
    const s = slotAt(o, sq(1, 0))
    // slide it out of the way first: (5,0) must be empty for a legal-looking move
    o.apply({ side: 1, id: o.cells[sq(5, 0)] - 1, from: sq(5, 0), to: sq(5, 0) })
    const moved = slotAt(o, sq(5, 0))
    expect(o.mask[moved] & bit(MINE, FLAG)).toBe(0)
    expect(o.mask[s] & bit(MINE)).not.toBe(0)
  })

  test('turning a corner on the railway marks an engineer', () => {
    const o = obs()
    const id = o.cells[sq(5, 0)] - 1
    // clear my (6,0) so the path exists
    o.cells[sq(6, 0)] = 0
    o.apply({ side: 1, id, from: sq(5, 0), to: sq(6, 0) })
    o.cells[sq(6, 1)] = 0
    o.apply({ side: 0, id: o.cells[sq(7, 0)] - 1, from: sq(7, 0), to: sq(8, 1) })
    o.cells[sq(6, 2)] = 0
    // (6,0) -> (6,1) -> ... is straight; go round the corner instead: (6,0) to (5,2) is not a straight line
    o.apply({ side: 1, id, from: sq(6, 0), to: sq(6, 1) })
    expect(o.mask[id - o.enemyBase]).not.toBe(bit(ENG))
    o.apply({ side: 0, id: o.cells[sq(8, 1)] - 1, from: sq(8, 1), to: sq(7, 0) })
    o.cells[sq(5, 2)] = 0
    o.apply({ side: 1, id, from: sq(6, 1), to: sq(5, 2) })
    expect(o.mask[id - o.enemyBase]).toBe(bit(ENG))
  })

  test('battle results bound the rank', () => {
    const o = obs()
    const mine = o.cells[sq(6, 0)] - 1 // my 师长
    expect(o.type[mine]).toBe(SHI)
    const theirs = o.cells[sq(5, 0)] - 1
    o.apply({ side: 0, id: mine, from: sq(6, 0), to: sq(5, 0), battle: { defId: theirs, result: LOSE } })
    // front row: no mine, no bomb. Bigger than 师长: 军长 or 司令.
    expect(o.mask[theirs - o.enemyBase]).toBe(bit(JUN, SILING))
    expect(o.pos[mine]).toBe(-1)
    expect(o.cells[sq(5, 0)]).toBe(theirs + 1)
  })

  test('both die against my 师长 in the front row means their 师长', () => {
    const o = obs()
    const mine = o.cells[sq(6, 0)] - 1
    const theirs = o.cells[sq(5, 0)] - 1
    o.apply({ side: 0, id: mine, from: sq(6, 0), to: sq(5, 0), battle: { defId: theirs, result: BOTH } })
    expect(o.mask[theirs - o.enemyBase]).toBe(bit(SHI))
    expect(o.cells[sq(5, 0)]).toBe(0)
  })

  test('a silent death is not the commander; a flag reveal is', () => {
    const o = obs()
    const mine = o.cells[sq(6, 4)] - 1 // my other 师长
    const theirs = o.cells[sq(5, 4)] - 1
    o.apply({ side: 0, id: mine, from: sq(6, 4), to: sq(5, 4), battle: { defId: theirs, result: WIN } })
    expect(o.mask[theirs - o.enemyBase] & bit(SILING, JUN, SHI)).toBe(0)

    const p = obs()
    // pretend my bomb sits on (6,0)
    const bomb = p.cells[sq(6, 0)] - 1
    p.type[bomb] = BOMB
    const victim = p.cells[sq(5, 0)] - 1
    p.apply({
      side: 0, id: bomb, from: sq(6, 0), to: sq(5, 0),
      battle: { defId: victim, result: BOTH }, reveal: [{ side: 1, pos: sq(0, 1) }],
    })
    expect(p.mask[victim - p.enemyBase]).toBe(bit(SILING))
    expect(p.enemyFlag).toBe(sq(0, 1))
    expect(p.mask[slotAt(p, sq(0, 1))]).toBe(bit(FLAG))
    expect(p.mask[slotAt(p, sq(0, 3))] & bit(FLAG)).toBe(0)
    for (let s = 0; s < 25; s++) if (s !== victim - p.enemyBase) expect(p.mask[s] & bit(SILING)).toBe(0)
  })

  test('an impossible report is flagged and ignored', () => {
    const o = obs()
    const a = o.cells[sq(6, 0)] - 1, b = o.cells[sq(6, 4)] - 1
    const x = o.cells[sq(5, 0)] - 1, y = o.cells[sq(5, 4)] - 1
    // both of my 师长 lose to two different pieces, then a third piece also claims to beat a 师长...
    o.apply({ side: 0, id: a, from: sq(6, 0), to: sq(5, 0), battle: { defId: x, result: LOSE } })
    o.apply({ side: 1, id: x, from: sq(5, 0), to: sq(6, 0) })
    o.apply({ side: 0, id: b, from: sq(6, 4), to: sq(5, 4), battle: { defId: y, result: LOSE } })
    expect(o.contradictions).toEqual([])
    // now x and y are 军长 and 司令 between them; a third front-row piece cannot also beat a 军长-or-better
    const c = o.cells[sq(6, 2)] - 1
    o.type[c] = SHI
    const z = o.cells[sq(5, 2)] - 1
    o.apply({ side: 1, id: y, from: sq(5, 4), to: sq(6, 4) })
    o.apply({ side: 0, id: c, from: sq(6, 2), to: sq(5, 2), battle: { defId: z, result: LOSE } })
    expect(o.contradictions).toEqual([4])
  })
})

describe('sampling', () => {
  test('samples respect masks and counts', () => {
    const o = obs()
    const mine = o.cells[sq(6, 0)] - 1
    const theirs = o.cells[sq(5, 0)] - 1
    o.apply({ side: 0, id: mine, from: sq(6, 0), to: sq(5, 0), battle: { defId: theirs, result: LOSE } })
    const worlds = o.sample(50, rng(7))
    expect(worlds.length).toBe(50)
    for (const w of worlds) {
      const counts = new Array(NTYPES).fill(0)
      w.forEach((t, s) => {
        counts[t]++
        expect(o.mask[s] & (1 << t)).not.toBe(0)
      })
      expect(counts).toEqual(COUNTS)
    }
    const m = o.marginals(rng(3), 300)
    const s = theirs - o.enemyBase
    expect(m[s * NTYPES + JUN] + m[s * NTYPES + SILING]).toBeCloseTo(1, 5)
  })

  test('observations stay in step with the referee over a random game', () => {
    const g = new Game(SAMPLE_LAYOUT, SAMPLE_LAYOUT, DEFAULT_RULES, 0)
    const views = [new Observation(0, SAMPLE_LAYOUT, DEFAULT_RULES, 0), new Observation(1, SAMPLE_LAYOUT, DEFAULT_RULES, 0)]
    const r = rng(11)
    for (let n = 0; n < 400 && g.winner < 0; n++) {
      const moves = g.legalMoves()
      const m = moves[(r() * moves.length) | 0]
      const ev = g.play(m >> 6, m & 63)
      for (const v of views) {
        v.apply(ev)
        expect([...v.cells]).toEqual([...g.world.cells])
        expect(v.contradictions).toEqual([])
        // the truth is always still possible
        for (let s = 0; s < 25; s++) expect(v.mask[s] & (1 << g.world.type[v.enemyBase + s])).not.toBe(0)
      }
    }
  })
})

describe('reading bomb threats from how the enemy moves', () => {
  // My 师长 on (6,0) takes the piece in front of it; an enemy piece then steps into the camp beside it.
  const scene = (to = sq(4, 1), fight = true) => {
    const o = obs()
    const big = o.cells[sq(6, 0)] - 1
    const front = o.cells[sq(5, 0)] - 1
    if (fight) o.apply({ side: 0, id: big, from: sq(6, 0), to: sq(5, 0), battle: { defId: front, result: WIN } })
    else {
      o.apply({ side: 0, id: front, from: sq(5, 0), to: sq(5, 0), edit: 'remove' })
      o.apply({ side: 0, id: big, from: sq(6, 0), to: sq(5, 0) })
    }
    const stalker = o.cells[sq(4, 2)] - 1
    o.apply({ side: 1, id: stalker, from: sq(4, 2), to })
    return { o, big, slot: stalker - o.enemyBase }
  }
  const bombChance = (o: Observation, slot: number) => o.marginals(rng(5), 2000)[slot * NTYPES + BOMB]

  test('a piece that closes in on a proven big piece is more likely a bomb', () => {
    const near = scene(), far = scene(sq(4, 2))
    expect(near.o.proven(near.big)).toBe(true)
    expect(near.o.stalking(near.big)).toEqual([near.slot])
    expect(far.o.stalkers()).toEqual([])
    expect(bombChance(near.o, near.slot)).toBeGreaterThan(bombChance(far.o, far.slot) * 1.5)
    // a hint, not a verdict: it can still be anything else
    expect(bombChance(near.o, near.slot)).toBeLessThan(0.7)
  })

  test('beating a piece that had itself taken my 团长 proves the winner is big, and the hint counts for more', () => {
    const o = obs()
    const tuan = o.cells[sq(6, 2)] - 1, jun = o.cells[sq(7, 2)] - 1
    o.type[tuan] = TUAN
    o.type[jun] = JUN
    const raider = o.cells[sq(5, 2)] - 1
    o.apply({ side: 1, id: raider, from: sq(5, 2), to: sq(6, 2), battle: { defId: tuan, result: WIN } })
    o.apply({ side: 0, id: jun, from: sq(7, 2), to: sq(6, 2), battle: { defId: raider, result: WIN } })
    // the raider was a 旅长 or a 师长, and the enemy knows which: my piece is a 师长 at least
    expect(o.mask[raider - o.enemyBase]).toBe(bit(LV, SHI))
    expect(o.exposure(jun)).toBeCloseTo(1, 5)
    const stalker = o.cells[sq(4, 2)] - 1
    o.apply({ side: 1, id: stalker, from: sq(4, 2), to: sq(5, 2) })
    const vague = scene()
    expect(vague.o.exposure(vague.big)).toBeLessThan(0.7)
    expect(o.bombLean(stalker - o.enemyBase)).toBeGreaterThan(vague.o.bombLean(vague.slot) * 2)
    expect(bombChance(o, stalker - o.enemyBase)).toBeGreaterThan(bombChance(vague.o, vague.slot))
  })

  test('a piece that steps where my winner can take it probably outranks it', () => {
    const play = (reads: boolean) => {
      const o = obs()
      o.readsIntent = reads
      const tuan = o.cells[sq(6, 0)] - 1
      o.type[tuan] = TUAN
      o.apply({ side: 0, id: tuan, from: sq(6, 0), to: sq(5, 0), battle: { defId: o.cells[sq(5, 0)] - 1, result: WIN } })
      o.apply({ side: 1, id: o.cells[sq(4, 4)] - 1, from: sq(4, 4), to: sq(4, 3) })
      o.apply({ side: 0, id: tuan, from: sq(5, 0), to: sq(6, 0) })
      const chaser = o.cells[sq(5, 1)] - 1
      o.apply({ side: 1, id: chaser, from: sq(5, 1), to: sq(5, 0) })
      return { o, slot: chaser - o.enemyBase }
    }
    const outranks = (o: Observation, slot: number) => {
      const m = o.marginals(rng(5), 2000)
      let p = 0
      for (let t = TUAN + 1; t < NTYPES; t++) p += m[slot * NTYPES + t]
      return p
    }
    const read = play(true), blind = play(false)
    expect(read.o.chased[read.slot]).toBe(TUAN)
    expect(outranks(read.o, read.slot)).toBeGreaterThan(outranks(blind.o, blind.slot) * 1.5)
    expect(outranks(read.o, read.slot)).toBeLessThan(0.95)
    // it had its chance to take my piece and let it go: less sure
    const keen = read.o.outrankLean(read.slot)
    read.o.apply({ side: 0, id: read.o.cells[sq(6, 4)] - 1, from: sq(6, 4), to: sq(6, 4) })
    read.o.apply({ side: 1, id: read.o.cells[sq(1, 4)] - 1, from: sq(1, 4), to: sq(1, 4) })
    expect(read.o.outrankLean(read.slot)).toBeLessThan(keen)
    expect(read.o.outrankLean(read.slot)).toBeGreaterThan(1)
  })

  test('a piece that steps into a camp on its own side is a likelier bomb', () => {
    const play = (to: number) => {
      const o = obs()
      const id = o.cells[sq(4, 2)] - 1
      o.apply({ side: 1, id, from: sq(4, 2), to })
      return { o, slot: id - o.enemyBase }
    }
    const camp = play(sq(4, 1)), open = play(sq(4, 2))
    expect(camp.o.sheltered[camp.slot]).toBe(1)
    expect(open.o.sheltered[open.slot]).toBe(0)
    expect(bombChance(camp.o, camp.slot)).toBeGreaterThan(bombChance(open.o, open.slot) * 1.3)
  })

  test('winning a fight would expose a big piece by as much as the loser was worth', () => {
    const o = obs()
    const tuan = o.cells[sq(6, 2)] - 1, jun = o.cells[sq(7, 2)] - 1, small = o.cells[sq(6, 1)] - 1
    o.type[tuan] = TUAN
    o.type[jun] = JUN
    const raider = o.cells[sq(5, 2)] - 1
    o.apply({ side: 1, id: raider, from: sq(5, 2), to: sq(6, 2), battle: { defId: tuan, result: WIN } })
    expect(o.exposure(jun)).toBe(0)
    // taking the raider would prove my piece big; taking an unknown front piece much less so
    expect(o.exposureAfter(jun, raider - o.enemyBase)).toBeCloseTo(1, 5)
    const vague = o.exposureAfter(jun, slotAt(o, sq(5, 0)))
    expect(vague).toBeGreaterThan(0.25)
    expect(vague).toBeLessThan(0.7)
    // a small piece has nothing to give away
    expect(o.exposureAfter(small, raider - o.enemyBase)).toBe(0)
    expect(o.bombsLeft()).toBe(2)
  })

  test('closing in on a piece that has shown nothing means nothing', () => {
    const { o, big, slot } = scene(sq(4, 1), false)
    expect(o.proven(big)).toBe(false)
    // no more than any piece that steps into a camp
    expect(o.closed[slot]).toBe(0)
    expect(o.bombLean(slot)).toBe(scene(sq(4, 3), false).o.bombLean(slot))
    expect(o.stalkers()).toEqual([])
  })

  test('a piece that could have struck and did not is less likely a bomb', () => {
    const { o, slot } = scene()
    // the piece already beside my 师长 on (4,0) was passed over when the other one moved
    expect(o.bombLean(slotAt(o, sq(4, 0)))).toBeLessThan(1)
    // each time the newcomer sits there without striking, the suspicion fades
    const fresh = o.bombLean(slot)
    const leans: number[] = []
    for (let n = 0; n < 6; n++) {
      o.apply({ side: 0, id: o.cells[sq(6, 4)] - 1, from: sq(6, 4), to: sq(6, 4) })
      const other = o.cells[sq(1, 4)] - 1
      o.apply({ side: 1, id: other, from: sq(1, 4), to: sq(1, 4) })
      leans.push(o.bombLean(slot))
    }
    expect(leans[0]).toBeLessThan(fresh)
    for (let n = 1; n < leans.length; n++) expect(leans[n]).toBeLessThan(leans[n - 1])
    expect(leans[5]).toBeLessThan(1)
    expect(o.stalkers()).toEqual([])
  })

  test('the hint says so when the big piece steps out of reach', () => {
    const { o, slot } = scene()
    const marg = o.marginals(rng(5), 500)
    const text = explain(o, marg, { move: (sq(5, 0) << 6) | sq(6, 0), score: 0 })
    expect(text).toContain('避开疑似炸弹')
    expect(text).toContain(`${Math.round(marg[slot * NTYPES + BOMB] * 100)}%`)
    // stepping somewhere still in reach is not described as getting away
    expect(explain(o, marg, { move: (sq(5, 0) << 6) | sq(4, 0), score: 0 })).not.toContain('避开疑似炸弹')
  })
})

describe('manual corrections (adviser mode)', () => {
  test('moving, removing and passing the turn change the board but not the inference', () => {
    const o = obs()
    const before = o.mask.slice()
    const theirs = o.cells[sq(5, 0)] - 1
    o.cells[sq(6, 0)] = 0 // pretend my piece there is gone so the square is free
    o.apply({ side: 0, id: theirs, from: sq(5, 0), to: sq(6, 0), edit: 'move' })
    expect(o.cells[sq(6, 0)]).toBe(theirs + 1)
    expect(o.cells[sq(5, 0)]).toBe(0)
    expect(o.turn).toBe(0)
    o.apply({ side: 0, id: theirs, from: sq(6, 0), to: sq(6, 0), edit: 'remove' })
    expect(o.pos[theirs]).toBe(-1)
    expect(o.cells[sq(6, 0)]).toBe(0)
    o.apply({ side: 0, id: 0, from: 0, to: 0, edit: 'turn' })
    expect(o.turn).toBe(1)
    expect([...o.mask]).toEqual([...before])
    expect(o.plies).toBe(0)
  })

  test('battleTypes lists what an enemy piece can be for each result', () => {
    const o = obs()
    // I attack with a 师长
    expect(o.battleTypes(false, SHI, WIN) & bit(JUN, SILING, BOMB, MINE)).toBe(0)
    expect(o.battleTypes(false, SHI, BOTH)).toBe(bit(SHI, BOMB))
    expect(o.battleTypes(false, SHI, LOSE)).toBe(bit(JUN, SILING, MINE))
    // the enemy attacks my 师长 and both die: their 师长 or a bomb
    expect(o.battleTypes(true, SHI, BOTH) & ~bit(FLAG, MINE)).toBe(bit(SHI, BOMB))
  })
})
