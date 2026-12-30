import { LOCAL_HQ, SLOT_OF, localToGlobal } from './board'
import {
  BOTH, BattleResult, ENG, FLAG, LOSE, Layout, MINE, PIECES_PER_SIDE, Rules, SILING, WIN, resolve,
} from './rules'
import { World, cloneWorld, encodeMove, genDest, listMoves, mobile, moveFrom, moveTo, sideOf, worldFromLayouts } from './world'

/** What both players see happen on one turn. Carries no piece types. */
export interface GameEvent {
  side: number
  id: number
  from: number
  to: number
  battle?: { defId: number; result: BattleResult }
  /** Flags shown because a 司令 died. */
  reveal?: { side: number; pos: number }[]
  /**
   * A correction entered by hand in adviser mode rather than a move:
   * 'move' puts piece `id` on `to`, 'remove' takes it off the board, 'turn'
   * hands the move to the other side. Corrections carry no inference.
   */
  edit?: 'move' | 'remove' | 'turn'
  /** 0 or 1 for a win, 2 for a draw. */
  winner?: number
  reason?: string
}

export const DRAW = 2

/** Number of a side's mines still on the board. */
export function minesLeft(w: World, side: number): number {
  let n = 0
  const base = side * PIECES_PER_SIDE
  for (let id = base; id < base + PIECES_PER_SIDE; id++) if (w.pos[id] >= 0 && w.type[id] === MINE) n++
  return n
}

export function flagSquare(w: World, side: number): number {
  const base = side * PIECES_PER_SIDE
  for (const li of LOCAL_HQ) {
    const id = base + SLOT_OF[li]
    if (w.type[id] === FLAG) return localToGlobal(side, li)
  }
  return -1
}

/** The referee: holds the true position and turns moves into public events. */
export class Game {
  world: World
  rules: Rules
  turn: number
  plies = 0
  quietPlies = 0
  winner = -1
  reason = ''
  history: GameEvent[] = []
  flagShown = [false, false]
  private seen = new Map<string, number>()

  constructor(l0: Layout, l1: Layout, rules: Rules, first = 0) {
    this.world = worldFromLayouts(l0, l1)
    this.rules = rules
    this.turn = first
    this.note()
  }

  private key(cells: Int8Array, turn: number): string {
    return String.fromCharCode(...cells) + turn
  }

  private note() {
    const k = this.key(this.world.cells, this.turn)
    this.seen.set(k, (this.seen.get(k) ?? 0) + 1)
  }

  /** Encoded legal moves for the side to move, with the long-chase rule applied. */
  legalMoves(): number[] {
    if (this.winner >= 0) return []
    const all = listMoves(this.world, this.turn)
    const last = this.history[this.history.length - 1]
    if (!last || last.battle || this.plies < 12) return all
    const target = last.to // the square the opponent's last-moved piece stands on
    const w = this.world
    const buf: number[] = []
    return all.filter((m) => {
      const from = moveFrom(m), to = moveTo(m)
      if (w.cells[to] !== 0) return true
      // Would this recreate a position already seen three times while attacking that piece?
      const id = w.cells[from] - 1
      const cells = w.cells.slice()
      cells[to] = cells[from]
      cells[from] = 0
      if ((this.seen.get(this.key(cells, 1 - this.turn)) ?? 0) < 3) return true
      const n = genDest(cells, to, this.turn, w.type[id] === ENG, buf, 0)
      for (let i = 0; i < n; i++) if (buf[i] === target) return false
      return true
    })
  }

  play(from: number, to: number): GameEvent {
    const w = this.world
    const id = w.cells[from] - 1
    if (id < 0 || sideOf(id) !== this.turn) throw new Error('not your piece')
    if (!this.legalMoves().includes(encodeMove(from, to))) throw new Error('illegal move')
    const ev: GameEvent = { side: this.turn, id, from, to }
    const defId = w.cells[to] - 1
    const dead: number[] = []
    if (defId >= 0) {
      const open = !this.rules.flagNeedsMinesCleared || minesLeft(w, sideOf(defId)) === 0
      const result = resolve(w.type[id], w.type[defId], this.rules, open)
      ev.battle = { defId, result }
      if (result !== LOSE) dead.push(defId)
      if (result !== WIN) dead.push(id)
      if (result === WIN && w.type[defId] === FLAG) {
        ev.winner = this.turn
        ev.reason = '军旗被夺'
      }
    }
    w.cells[from] = 0
    w.pos[id] = -1
    for (const d of dead) {
      if (d !== id) w.cells[w.pos[d]] = 0
      w.pos[d] = -1
    }
    if (!dead.includes(id)) {
      w.cells[to] = id + 1
      w.pos[id] = to
    }
    if (this.rules.revealFlagOnCommanderDeath) {
      for (const d of dead) {
        const s = sideOf(d)
        if (w.type[d] === SILING && !this.flagShown[s]) {
          this.flagShown[s] = true
          ;(ev.reveal ??= []).push({ side: s, pos: flagSquare(w, s) })
        }
      }
    }
    this.plies++
    this.quietPlies = ev.battle ? 0 : this.quietPlies + 1
    this.turn = 1 - this.turn
    this.note()
    if (ev.winner === undefined) {
      if (!this.hasMove(this.turn)) {
        ev.winner = 1 - this.turn
        ev.reason = '无子可走'
      } else if (this.quietPlies >= this.rules.drawPlies) {
        ev.winner = DRAW
        ev.reason = `连续 ${this.rules.drawPlies} 步没有吃子`
      }
    }
    if (ev.winner !== undefined) {
      this.winner = ev.winner
      this.reason = ev.reason ?? ''
    }
    this.history.push(ev)
    return ev
  }

  private hasMove(side: number): boolean {
    const w = this.world
    const base = side * PIECES_PER_SIDE
    const buf: number[] = []
    for (let id = base; id < base + PIECES_PER_SIDE; id++) {
      const p = w.pos[id]
      if (p < 0 || !mobile(w.type[id], p)) continue
      if (genDest(w.cells, p, side, w.type[id] === ENG, buf, 0) > 0) return true
    }
    return false
  }

  snapshot(): World {
    return cloneWorld(this.world)
  }
}

export { BOTH, LOSE, WIN }
