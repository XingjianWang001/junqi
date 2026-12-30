import { describe, expect, test } from 'bun:test'
import { ADJ, DIST, IS_CAMP, IS_HQ, IS_RAIL, N, RAIL_RAYS, SLOTS, SLOT_OF, localToGlobal, globalToLocal, sq } from '../src/engine/board'
import {
  BOMB, BOTH, DEFAULT_RULES, ENG, FLAG, JUN, LIAN, LOSE, LV, MINE, PAI, Rules, SHI, SILING, TUAN, WIN, YING,
  layoutErrors, resolve,
} from '../src/engine/rules'
import { emptyWorld, genDest, listMoves, encodeMove, plainMovePossible, World } from '../src/engine/world'
import { DRAW, Game } from '../src/engine/game'

/** Front row first. Camps are written as -1. */
const X = -1
const GRID = [
  [SHI, ENG, LIAN, PAI, SHI],
  [LV, X, LIAN, X, BOMB],
  [BOMB, YING, X, TUAN, LV],
  [JUN, X, ENG, X, LIAN],
  [SILING, ENG, YING, MINE, PAI],
  [TUAN, PAI, MINE, FLAG, MINE],
]
export const SAMPLE_LAYOUT = GRID.flat().filter((t) => t !== X)

function put(w: World, id: number, type: number, s: number) {
  w.cells[s] = id + 1
  w.pos[id] = s
  w.type[id] = type
}
const dests = (w: World, from: number) => {
  const id = w.cells[from] - 1
  const out: number[] = []
  genDest(w.cells, from, id < 25 ? 0 : 1, w.type[id] === ENG, out, 0)
  return out.sort((a, b) => a - b)
}

describe('board', () => {
  test('camps, headquarters and railway squares', () => {
    expect([...IS_CAMP].filter(Boolean).length).toBe(10)
    expect([...IS_HQ].filter(Boolean).length).toBe(4)
    // rows 1,5,6,10 (20) + columns 0 and 4 for rows 2-4 and 7-9 (12)
    expect([...IS_RAIL].filter(Boolean).length).toBe(32)
    expect(IS_RAIL[sq(5, 2)]).toBe(1)
    expect(IS_RAIL[sq(4, 2)]).toBe(0)
  })
  test('camps reach all eight neighbours', () => {
    for (let i = 0; i < N; i++) if (IS_CAMP[i]) expect(ADJ[i].length).toBe(8)
  })
  test('the front line is crossed only on columns 0, 2 and 4', () => {
    for (let c = 0; c < 5; c++) {
      expect(ADJ[sq(5, c)].includes(sq(6, c))).toBe(c % 2 === 0)
    }
  })
  test('railway lines run straight', () => {
    const fromCorner = RAIL_RAYS[sq(1, 0)].map((r) => r.length).sort()
    expect(fromCorner).toEqual([4, 9]) // along row 1, down column 0 to row 10
    expect(RAIL_RAYS[sq(5, 2)].flat().sort((a, b) => a - b)).toEqual([sq(5, 0), sq(5, 1), sq(5, 3), sq(5, 4), sq(6, 2)].sort((a, b) => a - b))
    expect(RAIL_RAYS[sq(0, 0)].length).toBe(0)
  })
  test('local coordinates', () => {
    expect(SLOTS.length).toBe(25)
    for (let side = 0; side < 2; side++) {
      for (let li = 0; li < 30; li++) expect(globalToLocal(side, localToGlobal(side, li))).toBe(li)
      expect(IS_HQ[localToGlobal(side, 26)]).toBe(1)
      expect(IS_CAMP[localToGlobal(side, 6)]).toBe(1)
    }
    expect(SLOT_OF[6]).toBe(-1)
    expect(DIST[sq(11, 1) * N + sq(0, 1)]).toBeGreaterThan(10)
  })
})

describe('battles', () => {
  const R = DEFAULT_RULES
  test('rank order', () => {
    expect(resolve(SILING, JUN, R)).toBe(WIN)
    expect(resolve(PAI, LIAN, R)).toBe(LOSE)
    expect(resolve(TUAN, TUAN, R)).toBe(BOTH)
    expect(resolve(ENG, PAI, R)).toBe(LOSE)
  })
  test('bombs', () => {
    expect(resolve(BOMB, SILING, R)).toBe(BOTH)
    expect(resolve(ENG, BOMB, R)).toBe(BOTH)
    expect(resolve(BOMB, MINE, R)).toBe(BOTH)
    expect(resolve(BOMB, MINE, { ...R, bombDestroysMine: false })).toBe(LOSE)
  })
  test('mines', () => {
    expect(resolve(ENG, MINE, R)).toBe(WIN)
    expect(resolve(SILING, MINE, R)).toBe(LOSE)
    expect(resolve(SILING, MINE, { ...R, mineExplodes: true })).toBe(BOTH)
  })
  test('flag', () => {
    expect(resolve(PAI, FLAG, R)).toBe(WIN)
    expect(resolve(BOMB, FLAG, R)).toBe(WIN)
    expect(resolve(PAI, FLAG, R, false)).toBe(LOSE)
  })
})

describe('layout rules', () => {
  test('sample layout is legal', () => expect(layoutErrors(SAMPLE_LAYOUT)).toEqual([]))
  test('bomb in the front row', () => {
    const l = SAMPLE_LAYOUT.slice()
    ;const bomb = l.indexOf(BOMB)
    ;[l[0], l[bomb]] = [l[bomb], l[0]]
    expect(layoutErrors(l)).toContain('炸弹不能放在第一排')
  })
  test('mine too far forward and flag outside headquarters', () => {
    const l = SAMPLE_LAYOUT.slice()
    const mine = l.indexOf(MINE), flag = l.indexOf(FLAG)
    ;[l[1], l[mine]] = [l[mine], l[1]]
    ;[l[2], l[flag]] = [l[flag], l[2]]
    const errs = layoutErrors(l)
    expect(errs).toContain('地雷只能放在最后两排')
    expect(errs).toContain('军旗只能放在大本营')
  })
})

describe('movement', () => {
  test('road pieces move one step; railway pieces slide until blocked', () => {
    const w = emptyWorld()
    put(w, 0, TUAN, sq(10, 0))
    put(w, 1, PAI, sq(10, 3)) // own piece blocks the row
    put(w, 25, LIAN, sq(3, 0)) // enemy on the column: capturable, not passable
    const d = dests(w, sq(10, 0))
    expect(d).toContain(sq(10, 2))
    expect(d).not.toContain(sq(10, 3))
    expect(d).not.toContain(sq(10, 4))
    expect(d).toContain(sq(3, 0))
    expect(d).not.toContain(sq(2, 0))
    expect(d).toContain(sq(11, 0))
    expect(d).not.toContain(sq(6, 1)) // would need a turn
  })
  test('only the engineer turns corners', () => {
    const w = emptyWorld()
    put(w, 0, ENG, sq(10, 0))
    expect(dests(w, sq(10, 0))).toContain(sq(6, 3))
    expect(dests(w, sq(10, 0))).toContain(sq(1, 4))
    expect(plainMovePossible(w.cells, sq(10, 0), sq(6, 3))).toBe(false)
    expect(plainMovePossible(w.cells, sq(10, 0), sq(6, 0))).toBe(true)
    put(w, 1, PAI, sq(8, 0))
    expect(plainMovePossible(w.cells, sq(10, 0), sq(6, 0))).toBe(false)
  })
  test('pieces in a camp cannot be attacked', () => {
    const w = emptyWorld()
    put(w, 0, SILING, sq(8, 1))
    put(w, 25, PAI, sq(7, 1))
    expect(dests(w, sq(8, 1))).not.toContain(sq(7, 1))
    expect(dests(w, sq(7, 1))).toContain(sq(8, 1))
  })
  test('mines, flags and headquarters pieces never move', () => {
    const w = emptyWorld()
    put(w, 0, MINE, sq(10, 2))
    put(w, 1, FLAG, sq(11, 1))
    put(w, 2, SILING, sq(11, 3))
    put(w, 3, PAI, sq(9, 0))
    const froms = new Set(listMoves(w, 0).map((m) => m >> 6))
    expect([...froms]).toEqual([sq(9, 0)])
  })
})

describe('game flow', () => {
  const mk = (rules: Rules = DEFAULT_RULES) => new Game(SAMPLE_LAYOUT, SAMPLE_LAYOUT, rules, 0)

  test('a battle reports only the result and removes the loser', () => {
    const g = mk()
    // side 0 师长 at (6,0) attacks side 1's piece at (5,0), which is 师长 too (mirror layout puts col 4 there)
    const ev = g.play(sq(6, 0), sq(5, 0))
    expect(ev.battle?.result).toBe(BOTH)
    expect(g.world.cells[sq(5, 0)]).toBe(0)
    expect(g.world.cells[sq(6, 0)]).toBe(0)
    expect(g.turn).toBe(1)
    expect(Object.keys(ev)).not.toContain('type')
  })

  test('rejects illegal moves and moves out of turn', () => {
    const g = mk()
    expect(() => g.play(sq(5, 0), sq(6, 0))).toThrow()
    expect(() => g.play(sq(6, 1), sq(5, 1))).toThrow()
  })

  test('commander death shows the flag', () => {
    const g = mk()
    const w = g.world
    // clear the board down to a few pieces
    for (let i = 0; i < N; i++) {
      const id = w.cells[i] - 1
      if (id >= 0 && w.type[id] !== FLAG && w.type[id] !== SILING && w.type[id] !== BOMB) {
        w.cells[i] = 0
        w.pos[id] = -1
      }
    }
    // move side 0's bomb next to side 1's commander
    const bomb = [...w.type].findIndex((t, id) => t === BOMB && id < 25 && w.pos[id] >= 0)
    const cmd = [...w.type].findIndex((t, id) => t === SILING && id >= 25)
    w.cells[w.pos[bomb]] = 0
    const target = w.pos[cmd]
    const next = ADJ[target].find((s) => w.cells[s] === 0 && !IS_CAMP[s])!
    w.cells[next] = bomb + 1
    w.pos[bomb] = next
    const ev = g.play(next, target)
    expect(ev.battle?.result).toBe(BOTH)
    expect(ev.reveal?.length).toBe(1)
    expect(ev.reveal![0].side).toBe(1)
    expect(w.type[w.cells[ev.reveal![0].pos] - 1]).toBe(FLAG)
    const g2 = mk({ ...DEFAULT_RULES, revealFlagOnCommanderDeath: false })
    expect(g2.rules.revealFlagOnCommanderDeath).toBe(false)
  })

  test('taking the flag wins; no moves loses; quiet play draws', () => {
    const g = mk({ ...DEFAULT_RULES, drawPlies: 4 })
    const w = g.world
    for (let i = 0; i < N; i++) {
      const id = w.cells[i] - 1
      if (id >= 0 && w.type[id] !== FLAG) {
        w.cells[i] = 0
        w.pos[id] = -1
      }
    }
    put(w, 0, PAI, sq(6, 0))
    put(w, 30, PAI, sq(5, 4))
    g.play(sq(6, 0), sq(7, 0))
    g.play(sq(5, 4), sq(4, 4))
    g.play(sq(7, 0), sq(6, 0))
    const ev = g.play(sq(4, 4), sq(5, 4))
    expect(ev.winner).toBe(DRAW)

    const h = mk()
    const v = h.world
    for (let i = 0; i < N; i++) {
      const id = v.cells[i] - 1
      if (id >= 0 && v.type[id] !== FLAG) {
        v.cells[i] = 0
        v.pos[id] = -1
      }
    }
    const flag1 = v.pos[[...v.type].findIndex((t, id) => t === FLAG && id >= 25)]
    const beside = ADJ[flag1].find((s) => v.cells[s] === 0)!
    put(v, 0, PAI, beside)
    put(v, 30, MINE, sq(1, 0))
    const win = h.play(beside, flag1)
    expect(win.winner).toBe(0)

    const k = mk()
    const u = k.world
    for (let i = 0; i < N; i++) {
      const id = u.cells[i] - 1
      if (id >= 0 && u.type[id] !== FLAG) {
        u.cells[i] = 0
        u.pos[id] = -1
      }
    }
    put(u, 0, PAI, sq(6, 0))
    put(u, 30, MINE, sq(1, 0)) // side 1 has nothing that can move
    const stuck = k.play(sq(6, 0), sq(7, 0))
    expect(stuck.winner).toBe(0)
    expect(stuck.reason).toBe('无子可走')
  })

  test('flag protected until the mines are cleared when that rule is on', () => {
    const g = mk({ ...DEFAULT_RULES, flagNeedsMinesCleared: true })
    const w = g.world
    const flag1 = w.pos[[...w.type].findIndex((t, id) => t === FLAG && id >= 25)]
    for (let i = 0; i < N; i++) {
      const id = w.cells[i] - 1
      if (id >= 0 && w.type[id] !== FLAG && w.type[id] !== MINE) {
        w.cells[i] = 0
        w.pos[id] = -1
      }
    }
    const beside = ADJ[flag1].find((s) => w.cells[s] === 0)!
    put(w, 0, PAI, beside)
    put(w, 1, PAI, sq(6, 0))
    put(w, 30, PAI, sq(5, 4))
    const ev = g.play(beside, flag1)
    expect(ev.battle?.result).toBe(LOSE)
    expect(ev.winner).toBeUndefined()
  })

  test('encodeMove round trip', () => {
    const m = encodeMove(59, 1)
    expect(m >> 6).toBe(59)
    expect(m & 63).toBe(1)
  })
})
