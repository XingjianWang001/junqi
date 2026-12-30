import { ADJ, DIST, IS_CAMP, IS_HQ, IS_RAIL, N, RAIL_ADJ, RAIL_RAYS, rowOf } from './board'
import {
  BOMB, BOTH, ENG, FLAG, LOSE, MINE, NTYPES, PIECES_PER_SIDE, Rules, SILING, WIN, resolve,
} from './rules'
import { NP, World } from './world'

export const MATE = 100000
const MAX_PLY = 40
const MAX_MOVES = 192
const P = PIECES_PER_SIDE

/** Material values by type. Bombs, mines and engineers are adjusted in evaluate(). */
export const VAL = [0, 40, 130, 45, 30, 45, 70, 100, 140, 200, 300, 400]
// Reward for each row a piece has advanced, by type.
const ADVANCE = [0, 0, 0.5, 0.5, 1.5, 2, 2.5, 3, 3, 3, 2, 1.5]
// Reward for standing close to the enemy flag, by distance.
const PRESSURE = [0, 34, 20, 11, 5, 2]

export interface EvalWeights {
  campOwn: number
  campEnemy: number
  rail: number
  pressure: number
  advance: number
  topDog: number
  secretFlag: number
  mineGuard: number
  /** Pull towards the enemy flag from anywhere on the board, per square closer. */
  far: number
  /** Pull of an engineer towards the nearest enemy mine, per square closer. */
  engMine: number
}
export const DEFAULT_WEIGHTS: EvalWeights = {
  campOwn: 5, campEnemy: 14, rail: 2, pressure: 1, advance: 1, topDog: 60, secretFlag: 50, mineGuard: 25, far: 0.5, engMine: 2,
}

/** Alpha-beta search over one fully known position. */
export class Searcher {
  cells = new Int8Array(N)
  type = new Int8Array(NP)
  pos = new Int8Array(NP)
  rules: Rules
  weights: EvalWeights
  flagSq = [-1, -1]
  nodes = 0
  deadline = Infinity
  stopped = false

  private moves = new Int32Array(MAX_PLY * MAX_MOVES)
  private order = new Int32Array(MAX_PLY * MAX_MOVES)
  private uMover = new Int8Array(MAX_PLY)
  private uVictim = new Int8Array(MAX_PLY)
  private uFrom = new Int8Array(MAX_PLY)
  private uTo = new Int8Array(MAX_PLY)
  private uRes = new Int8Array(MAX_PLY)
  private history = new Int32Array(64 * 64)
  private visited = new Uint8Array(N)
  private queue = new Int8Array(N)
  private mineSq = new Int8Array(6)

  constructor(rules: Rules, weights: EvalWeights = DEFAULT_WEIGHTS) {
    this.rules = rules
    this.weights = weights
  }

  load(w: World) {
    this.cells.set(w.cells)
    this.type.set(w.type)
    this.pos.set(w.pos)
    this.flagSq = [-1, -1]
    for (let id = 0; id < NP; id++) if (w.type[id] === FLAG && w.pos[id] >= 0) this.flagSq[id < P ? 0 : 1] = w.pos[id]
    this.history.fill(0)
  }

  /** Outcome of the piece on `from` moving onto the piece on `to`. */
  outcome(mover: number, victim: number): number {
    const vt = this.type[victim]
    let open = true
    if (vt === FLAG && this.rules.flagNeedsMinesCleared) {
      const base = victim < P ? 0 : P
      for (let id = base; id < base + P; id++) if (this.pos[id] >= 0 && this.type[id] === MINE) open = false
    }
    return resolve(this.type[mover], vt, this.rules, open)
  }

  /** Plays a move. Returns true when it captures the flag. */
  make(m: number, ply: number): boolean {
    const from = m >> 6, to = m & 63
    const { cells, pos } = this
    const mover = cells[from] - 1
    const victim = cells[to] - 1
    let res = -1
    this.uMover[ply] = mover
    this.uVictim[ply] = victim
    this.uFrom[ply] = from
    this.uTo[ply] = to
    cells[from] = 0
    if (victim < 0) {
      cells[to] = mover + 1
      pos[mover] = to
    } else {
      res = this.outcome(mover, victim)
      if (res === WIN) {
        pos[victim] = -1
        cells[to] = mover + 1
        pos[mover] = to
      } else if (res === LOSE) {
        pos[mover] = -1
      } else {
        pos[mover] = -1
        pos[victim] = -1
        cells[to] = 0
      }
    }
    this.uRes[ply] = res
    return res === WIN && this.type[victim] === FLAG
  }

  unmake(ply: number) {
    const mover = this.uMover[ply], victim = this.uVictim[ply]
    const from = this.uFrom[ply], to = this.uTo[ply]
    const { cells, pos } = this
    cells[from] = mover + 1
    pos[mover] = from
    if (victim >= 0) {
      cells[to] = victim + 1
      pos[victim] = to
    } else {
      cells[to] = 0
    }
  }

  /**
   * Generates moves for `side` into the buffer for `ply` with an ordering score
   * for each. `mode` 0: everything; 1: skip attacks that only lose the attacker;
   * 2: profitable captures only.
   */
  gen(side: number, ply: number, mode: number): number {
    const { cells, type, pos, moves, order, history, visited, queue } = this
    const off = ply * MAX_MOVES
    let n = 0
    const base = side * P
    const add = (from: number, to: number, mover: number) => {
      const c = cells[to]
      if (c === 0) {
        if (mode === 2) return
        moves[off + n] = (from << 6) | to
        order[off + n] = history[(from << 6) | to]
        n++
        return
      }
      const victim = c - 1
      const res = this.outcome(mover, victim)
      const va = VAL[type[mover]], vv = type[victim] === FLAG ? 5000 : VAL[type[victim]]
      let s: number
      if (res === WIN) s = 1000000 + vv * 10 - va
      else if (res === BOTH) {
        if (mode === 2 && vv <= va) return
        s = 500000 + (vv - va) * 10
      } else {
        if (mode !== 0) return
        s = -1000000
      }
      moves[off + n] = (from << 6) | to
      order[off + n] = s
      n++
    }
    for (let id = base; id < base + P; id++) {
      const from = pos[id]
      if (from < 0) continue
      const t = type[id]
      if (t === FLAG || t === MINE || IS_HQ[from]) continue
      const adj = ADJ[from]
      for (let i = 0; i < adj.length; i++) {
        const to = adj[i]
        const c = cells[to]
        if (c === 0) add(from, to, id)
        else if ((c - 1 < P ? 0 : 1) !== side && !IS_CAMP[to]) add(from, to, id)
      }
      if (!IS_RAIL[from]) continue
      if (t === ENG) {
        visited.fill(0)
        visited[from] = 1
        for (let i = 0; i < adj.length; i++) visited[adj[i]] = 2
        let head = 0, tail = 0
        queue[tail++] = from
        while (head < tail) {
          const a = queue[head++]
          const ra = RAIL_ADJ[a]
          for (let i = 0; i < ra.length; i++) {
            const b = ra[i]
            if (visited[b] === 1) continue
            const c = cells[b]
            if (c === 0) {
              if (visited[b] === 0) add(from, b, id)
              visited[b] = 1
              queue[tail++] = b
            } else {
              if (visited[b] === 0 && (c - 1 < P ? 0 : 1) !== side) add(from, b, id)
              visited[b] = 1
            }
          }
        }
      } else {
        const rays = RAIL_RAYS[from]
        for (let r = 0; r < rays.length; r++) {
          const ray = rays[r]
          for (let i = 0; i < ray.length; i++) {
            const to = ray[i]
            const c = cells[to]
            if (c === 0) {
              if (i > 0) add(from, to, id)
            } else {
              if (i > 0 && (c - 1 < P ? 0 : 1) !== side) add(from, to, id)
              break
            }
          }
        }
      }
    }
    return n
  }

  /** Moves the best remaining move to position i. */
  private pick(off: number, i: number, n: number) {
    const { moves, order } = this
    let best = i
    for (let j = i + 1; j < n; j++) if (order[off + j] > order[off + best]) best = j
    if (best !== i) {
      const m = moves[off + i], s = order[off + i]
      moves[off + i] = moves[off + best]
      order[off + i] = order[off + best]
      moves[off + best] = m
      order[off + best] = s
    }
  }

  /** Static score from `side`'s point of view. */
  evaluate(side: number): number {
    const { type, pos, flagSq, weights: W } = this
    let top0 = 0, top1 = 0, bombs0 = 0, bombs1 = 0, mines0 = 0, mines1 = 0, eng0 = 0, eng1 = 0
    const mineSq = this.mineSq
    for (let id = 0; id < NP; id++) {
      if (pos[id] < 0) continue
      const t = type[id]
      if (id < P) {
        if (t === BOMB) bombs0++
        else if (t === MINE) mineSq[mines0++] = pos[id]
        else if (t === ENG) eng0++
        if (t > top0) top0 = t
      } else {
        if (t === BOMB) bombs1++
        else if (t === MINE) mineSq[3 + mines1++] = pos[id]
        else if (t === ENG) eng1++
        if (t > top1) top1 = t
      }
    }
    let total = 0
    for (let id = 0; id < NP; id++) {
      const s = pos[id]
      if (s < 0) continue
      const t = type[id]
      if (t === FLAG) continue
      const mine = id < P
      const myFlag = mine ? flagSq[0] : flagSq[1]
      const theirFlag = mine ? flagSq[1] : flagSq[0]
      let v: number
      if (t === MINE) {
        v = 30 + (myFlag >= 0 && DIST[s * N + myFlag] === 1 ? W.mineGuard : 0)
      } else {
        const theirTop = mine ? top1 : top0
        if (t === BOMB) v = 80 + 0.25 * VAL[theirTop]
        else if (t === ENG) {
          v = 35 + 8 * (mine ? mines1 : mines0)
          if ((mine ? eng0 : eng1) === 1) v += 20
          if (W.engMine > 0 && !IS_HQ[s]) {
            let near = 99
            const k = mine ? mines1 : mines0, o = mine ? 3 : 0
            for (let i = 0; i < k; i++) {
              const d = DIST[s * N + mineSq[o + i]]
              if (d < near) near = d
            }
            if (near < 10) v += W.engMine * (10 - near)
          }
        } else {
          v = VAL[t]
          if (t === SILING && this.rules.revealFlagOnCommanderDeath) v += W.secretFlag
          if (t > theirTop && (mine ? bombs1 : bombs0) === 0) v += W.topDog
        }
        if (IS_HQ[s]) v *= 0.4
        else {
          const adv = mine ? 11 - rowOf(s) : rowOf(s)
          v += W.advance * ADVANCE[t] * (adv > 8 ? 8 : adv)
          if (IS_CAMP[s]) v += (s >= 30) === mine ? W.campOwn : W.campEnemy
          else if (IS_RAIL[s]) v += W.rail
          if (theirFlag >= 0) {
            const d = DIST[s * N + theirFlag]
            if (d <= 5) v += W.pressure * PRESSURE[d]
            if (d < 16) v += W.far * (16 - d)
          }
        }
      }
      total += mine ? v : -v
    }
    return side === 0 ? total : -total
  }

  private quiesce(side: number, alpha: number, beta: number, ply: number, qd: number): number {
    this.nodes++
    const stand = this.evaluate(side)
    if (stand >= beta || qd === 0 || ply >= MAX_PLY - 1) return stand
    if (stand > alpha) alpha = stand
    const off = ply * MAX_MOVES
    const n = this.gen(side, ply, 2)
    let best = stand
    for (let i = 0; i < n; i++) {
      this.pick(off, i, n)
      const m = this.moves[off + i]
      let score: number
      if (this.make(m, ply)) score = MATE - ply
      else score = -this.quiesce(1 - side, -beta, -alpha, ply + 1, qd - 1)
      this.unmake(ply)
      if (score > best) {
        best = score
        if (score > alpha) {
          alpha = score
          if (alpha >= beta) break
        }
      }
    }
    return best
  }

  negamax(side: number, depth: number, alpha: number, beta: number, ply: number): number {
    if (depth <= 0) return this.quiesce(side, alpha, beta, ply, 4)
    if ((++this.nodes & 1023) === 0 && performance.now() > this.deadline) this.stopped = true
    if (this.stopped) return 0
    const off = ply * MAX_MOVES
    const n = this.gen(side, ply, 1)
    if (n === 0) {
      // only losing attacks may remain; if none at all the side to move has lost
      return this.gen(side, ply, 0) === 0 ? -MATE + ply : this.evaluate(side) - 50
    }
    let best = -Infinity
    for (let i = 0; i < n; i++) {
      this.pick(off, i, n)
      const m = this.moves[off + i]
      let score: number
      if (this.make(m, ply)) score = MATE - ply
      else score = -this.negamax(1 - side, depth - 1, -beta, -alpha, ply + 1)
      this.unmake(ply)
      if (this.stopped) return 0
      if (score > best) {
        best = score
        if (score > alpha) {
          alpha = score
          if (alpha >= beta) {
            if (this.cells[m & 63] === 0 && this.history[m] < 400000) this.history[m] += depth * depth
            break
          }
        }
      }
    }
    return best
  }

  /** Score of playing `m` for `side` and then searching `depth - 1` further plies. */
  scoreMove(side: number, m: number, depth: number, floor: number): number {
    let score: number
    if (this.make(m, 0)) score = MATE
    else score = -this.negamax(1 - side, depth - 1, -MATE * 2, -floor, 1)
    this.unmake(0)
    return score
  }
}

export { NTYPES }
