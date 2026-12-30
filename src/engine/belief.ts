import { IS_CAMP, IS_HQ, N, halfOf, slotSquare } from './board'
import type { GameEvent } from './game'
import {
  ALL_MASK, BOMB, COUNTS, ENG, FLAG, LOSE, Layout, MINE, NTYPES, PIECES_PER_SIDE, Rules, SHI, SILING, WIN,
  layoutScenarios, resolve, slotMask,
} from './rules'
import { NP, World, genDest, plainMovePossible, sideOf } from './world'

const P = PIECES_PER_SIDE
const reach: number[] = []

/** Of the ranks above each rank, the share that is 师长 or better: what beating a piece of that rank proves. */
const BIG_ABOVE = new Float32Array(NTYPES).fill(1)
for (let t = ENG; t < SILING; t++) {
  let above = 0, big = 0
  for (let u = t + 1; u < NTYPES; u++) {
    above += COUNTS[u]
    if (u >= SHI) big += COUNTS[u]
  }
  BIG_ABOVE[t] = big / above
}
export type Rng = () => number

// ---- Prior: how likely each type is on each starting slot ----------------

const uniformPrior = new Float32Array(P * NTYPES)
for (let s = 0; s < P; s++) {
  const m = slotMask(s)
  let sum = 0
  for (let t = 0; t < NTYPES; t++) if (m & (1 << t)) sum += COUNTS[t]
  for (let t = 0; t < NTYPES; t++) if (m & (1 << t)) uniformPrior[s * NTYPES + t] = COUNTS[t] / sum
}
let prior = uniformPrior

/** Install a slot x type table (25 x 12, rows summing to 1) learned from generated layouts. */
export function setPrior(table: ArrayLike<number>, trust = 0.7) {
  const p = new Float32Array(P * NTYPES)
  for (let i = 0; i < p.length; i++) p[i] = trust * table[i] + (1 - trust) * uniformPrior[i]
  prior = p
}

// ---- Assignment feasibility (pieces -> types with fixed counts) -----------

const assigned: number[][] = Array.from({ length: NTYPES }, () => [])
const seenType = new Uint8Array(NTYPES)
const pieceType = new Int8Array(P)

function augment(i: number, mask: ArrayLike<number>): boolean {
  const m = mask[i]
  for (let t = 0; t < NTYPES; t++) {
    if (!(m & (1 << t)) || seenType[t]) continue
    seenType[t] = 1
    const list = assigned[t]
    if (list.length < COUNTS[t]) {
      list.push(i)
      pieceType[i] = t
      return true
    }
    for (let k = 0; k < list.length; k++) {
      if (augment(list[k], mask)) {
        list[k] = i
        pieceType[i] = t
        return true
      }
    }
  }
  return false
}

/** Finds one assignment that satisfies every mask and the piece counts, or null. */
export function findAssignment(mask: ArrayLike<number>): Int8Array | null {
  for (let t = 0; t < NTYPES; t++) assigned[t].length = 0
  for (let i = 0; i < P; i++) {
    seenType.fill(0)
    if (!augment(i, mask)) return null
  }
  return pieceType.slice()
}

/** Removes every type a piece cannot hold in any complete assignment. False if none exists. */
export function tighten(mask: Uint16Array): boolean {
  const base = findAssignment(mask)
  if (!base) return false
  const trial = new Uint16Array(P)
  for (let i = 0; i < P; i++) {
    const m = mask[i]
    if ((m & (m - 1)) === 0) continue
    for (let t = 0; t < NTYPES; t++) {
      const bit = 1 << t
      if (!(m & bit) || base[i] === t) continue
      trial.set(mask)
      trial[i] = bit
      if (!findAssignment(trial)) mask[i] &= ~bit
    }
  }
  return true
}

// ---- Observation: one player's view of the game ---------------------------

export class Observation {
  side: number
  enemyBase: number
  rules: Rules
  cells = new Int8Array(N)
  pos = new Int8Array(NP).fill(-1)
  /** Own piece types; -1 for enemy pieces. */
  type = new Int8Array(NP).fill(-1)
  /** Possible types of each enemy piece (by slot), alive or dead. */
  mask = new Uint16Array(P)
  /** The arrangements of mines and flag the rules allow (see rules.layoutScenarios). */
  private overlays: Uint16Array[]
  /** One tightened mask set per arrangement that still fits everything observed. */
  scenarios: Uint16Array[] = []
  moved = new Uint8Array(NP)
  /** For each of my pieces, the enemy slots it has beaten. The enemy knows what those were, so they bound its rank from below. */
  beaten: number[][] = Array.from({ length: NP }, () => [])
  /** Per enemy slot: has it moved into striking range of one of my proven big pieces? 1 into a camp, 2 onto an open square. */
  closed = new Uint8Array(P)
  /** Exposure of the piece it closed in on. */
  closedOn = new Float32Array(P)
  /** Per enemy slot: times it could have struck a proven big piece and was not used to, counted since it last closed in. */
  passes = new Uint8Array(P)
  /** Exposure of the most exposed piece it passed up. */
  passedOn = new Float32Array(P)
  /** Per enemy slot: rank of the piece of mine it chased, or -1. Chasing is stepping onto an open square beside a piece that has won a fight. */
  chased = new Int8Array(P).fill(-1)
  /** Per enemy slot: times since the chase that it could have struck such a piece and did not. */
  chasePasses = new Uint8Array(P)
  /** Per enemy slot: has it stepped into a camp on its own side? Only a piece that minds being touched needs to. */
  sheltered = new Uint8Array(P)
  /** Off: the enemy's moves around my big pieces are not read as hints about bombs. */
  readsIntent = true
  turn: number
  plies = 0
  quietPlies = 0
  enemyFlag = -1
  /** Indexes of events whose battle report clashed with earlier ones and was ignored. */
  contradictions: number[] = []
  events: GameEvent[] = []

  constructor(side: number, layout: Layout, rules: Rules, first = 0) {
    this.side = side
    this.enemyBase = (1 - side) * P
    this.rules = rules
    this.turn = first
    for (let slot = 0; slot < P; slot++) {
      const mine = side * P + slot, theirs = this.enemyBase + slot
      const a = slotSquare(side, slot), b = slotSquare(1 - side, slot)
      this.cells[a] = mine + 1
      this.pos[mine] = a
      this.type[mine] = layout[slot]
      this.cells[b] = theirs + 1
      this.pos[theirs] = b
      this.mask[slot] = slotMask(slot)
    }
    this.overlays = layoutScenarios(rules)
    this.settle()
  }

  /**
   * Works out which arrangements still fit, and narrows `mask` to the types
   * each piece can hold in at least one of them. False when none fits.
   */
  settle(): boolean {
    const fit: Uint16Array[] = []
    const union = new Uint16Array(P)
    for (const o of this.overlays) {
      const m = this.mask.map((v, i) => v & o[i])
      if (!tighten(m)) continue
      fit.push(m)
      for (let i = 0; i < P; i++) union[i] |= m[i]
    }
    if (fit.length === 0) return false
    this.scenarios = fit
    this.mask.set(union)
    return true
  }

  isEnemy(id: number): boolean {
    return sideOf(id) !== this.side
  }

  /** Bitmask of the enemy types that would give `result` in a battle against my piece of type `t`. */
  battleTypes(enemyMoved: boolean, t: number, result: number): number {
    let allowed = 0
    for (let x = 0; x < NTYPES; x++) {
      let r: number
      if (enemyMoved) r = resolve(x, t, this.rules, true)
      else if (x === FLAG) r = result === LOSE && this.rules.flagNeedsMinesCleared ? LOSE : WIN
      else r = resolve(t, x, this.rules, true)
      if (r === result) allowed |= 1 << x
    }
    return allowed
  }

  apply(ev: GameEvent) {
    const index = this.events.length
    this.events.push(ev)
    if (ev.edit) {
      if (ev.edit === 'turn') this.turn = 1 - this.turn
      else {
        if (this.pos[ev.id] >= 0) this.cells[this.pos[ev.id]] = 0
        this.pos[ev.id] = ev.edit === 'move' ? ev.to : -1
        if (ev.edit === 'move') this.cells[ev.to] = ev.id + 1
      }
      return
    }
    const before = this.mask.slice()
    const enemyMoved = ev.side !== this.side
    const { cells, pos } = this
    let bad = false

    if (enemyMoved) {
      this.readIntent(ev)
      const e = ev.id - this.enemyBase
      let m = this.mask[e] & ~((1 << FLAG) | (1 << MINE))
      if (!plainMovePossible(cells, ev.from, ev.to)) m &= 1 << ENG
      this.mask[e] = m
    }
    this.moved[ev.id] = 1

    const dead: number[] = []
    if (ev.battle) {
      const { defId, result } = ev.battle
      const mineId = enemyMoved ? defId : ev.id
      const theirId = enemyMoved ? ev.id : defId
      this.mask[theirId - this.enemyBase] &= this.battleTypes(enemyMoved, this.type[mineId], result)
      if (result === (enemyMoved ? LOSE : WIN)) this.beaten[mineId].push(theirId - this.enemyBase)
      if (result !== LOSE) dead.push(defId)
      if (result !== WIN) dead.push(ev.id)
    }

    // move the pieces
    cells[ev.from] = 0
    pos[ev.id] = -1
    for (const d of dead) {
      if (d !== ev.id) cells[pos[d]] = 0
      pos[d] = -1
    }
    if (!dead.includes(ev.id)) {
      cells[ev.to] = ev.id + 1
      pos[ev.id] = ev.to
    }

    const shown = ev.reveal?.find((r) => r.side !== this.side)
    if (this.rules.revealFlagOnCommanderDeath && this.enemyFlag < 0) {
      for (const d of dead) {
        if (!this.isEnemy(d)) continue
        if (shown) this.mask[d - this.enemyBase] &= 1 << SILING
        else this.mask[d - this.enemyBase] &= ~(1 << SILING)
      }
    }
    if (shown) {
      this.enemyFlag = shown.pos
      const flagId = cells[shown.pos] - 1
      if (flagId < 0 || !this.isEnemy(flagId)) bad = true
      else {
        for (let s = 0; s < P; s++) {
          if (s === flagId - this.enemyBase) this.mask[s] &= 1 << FLAG
          else this.mask[s] &= ~(1 << FLAG)
        }
      }
    }

    if (bad || !this.settle()) {
      // The report cannot be true given earlier ones: keep the move, drop its inference.
      this.mask.set(before)
      if (shown) this.enemyFlag = -1
      this.contradictions.push(index)
    }

    this.plies++
    this.quietPlies = ev.battle ? 0 : this.quietPlies + 1
    this.turn = 1 - ev.side
  }

  /**
   * How sure the enemy can be, from 0 to 1, that my piece `id` is a 师长 or
   * better. They know exactly what it beat; I know that only as a set of
   * possibilities, weighed here by the prior. Beating a piece that had itself
   * taken my 团长 proves it outright; beating an unknown small fry proves little.
   */
  exposure(id: number): number {
    if (this.type[id] < SHI || this.pos[id] < 0) return 0
    let best = 0
    for (const s of this.beaten[id]) best = Math.max(best, this.proof(s, NTYPES))
    return best
  }

  /** What beating enemy slot `s` proves about the winner, given `s` ranks below `below`. */
  private proof(s: number, below: number): number {
    let all = 0, big = 0
    for (let t = ENG; t < below; t++) {
      if (!(this.mask[s] & (1 << t))) continue
      const w = prior[s * NTYPES + t] + 1e-4
      all += w
      big += w * BIG_ABOVE[t]
    }
    return all > 0 ? big / all : 0
  }

  /** What exposure(id) would become if my piece `id` went on to beat enemy slot `s`. */
  exposureAfter(id: number, s: number): number {
    if (this.type[id] < SHI) return 0
    return Math.max(this.exposure(id), this.proof(s, this.type[id]))
  }

  /** How many bombs the enemy may still have. */
  bombsLeft(): number {
    let n = COUNTS[BOMB]
    for (let s = 0; s < P; s++) if (this.pos[this.enemyBase + s] < 0 && this.mask[s] === 1 << BOMB) n--
    return n
  }

  /** One of my big pieces that has won a fight, so the enemy has some reason to think it big. */
  proven(id: number): boolean {
    return this.exposure(id) > 0
  }

  private mostExposed(ids: number[]): number {
    let e = 0
    for (const id of ids) e = Math.max(e, this.exposure(id))
    return e
  }

  /** My pieces that a piece standing on `from` could strike in one move on this board. */
  private strikable(cells: Int8Array, from: number): number[] {
    const out: number[] = []
    const n = genDest(cells, from, 1 - this.side, false, reach, 0)
    for (let i = 0; i < n; i++) {
      const id = cells[reach[i]] - 1
      if (id >= 0) out.push(id)
    }
    return out
  }

  /** My proven big pieces that enemy slot `s` could strike next move. */
  targets(s: number, cells: Int8Array = this.cells): number[] {
    const at = this.pos[this.enemyBase + s]
    return at < 0 ? [] : this.strikable(cells, at).filter((id) => this.proven(id))
  }

  /**
   * Reads the enemy's choice of move as a hint about what their pieces are.
   * A hint only shifts the odds: a small piece can bluff the same way.
   * Runs before the move is made on the board.
   */
  private readIntent(ev: GameEvent) {
    const { cells } = this
    const bomb = 1 << BOMB
    const winner = (id: number) => this.beaten[id].length > 0
    // Whatever could have hit a piece of mine and was not used to: less likely a bomb, less likely the bigger piece.
    for (let s = 0; s < P; s++) {
      const id = this.enemyBase + s
      const at = this.pos[id]
      if (at < 0 || IS_HQ[at]) continue
      const hit = this.strikable(cells, at)
      const struck = id === ev.id && ev.battle ? ev.battle.defId : -1
      if (this.chased[s] >= 0 && this.chasePasses[s] < 255 && (struck < 0 || !winner(struck)) && hit.some(winner)) this.chasePasses[s]++
      if (!(this.mask[s] & bomb) || (struck >= 0 && this.proven(struck))) continue
      const spared = hit.filter((h) => this.proven(h))
      if (spared.length === 0) continue
      if (this.passes[s] < 255) this.passes[s]++
      this.passedOn[s] = Math.max(this.passedOn[s], this.mostExposed(spared))
    }
    if (ev.battle) return
    const s = ev.id - this.enemyBase
    if (IS_CAMP[ev.to] && !IS_CAMP[ev.from] && halfOf(ev.to) !== this.side) this.sheltered[s] = 1
    const before = this.strikable(cells, ev.from)
    cells[ev.from] = 0
    cells[ev.to] = ev.id + 1
    const fresh = this.strikable(cells, ev.to).filter((id) => !before.includes(id))
    cells[ev.to] = 0
    cells[ev.from] = ev.id + 1
    // Stepping where a piece that has won a fight can take it: it expects to survive that, or to gain by it.
    const dared = IS_CAMP[ev.to] ? [] : fresh.filter(winner)
    if (dared.length > 0) {
      this.chased[s] = Math.max(...dared.map((id) => this.type[id]))
      this.chasePasses[s] = 0
    }
    // Closing in on a proven big piece it could not reach before is what a bomb does.
    const big = fresh.filter((id) => this.proven(id))
    if (big.length > 0 && this.mask[s] & bomb) {
      this.closed[s] = IS_CAMP[ev.to] ? 1 : 2
      this.closedOn[s] = this.mostExposed(big)
      this.passes[s] = 0
      this.passedOn[s] = 0
    }
  }

  /**
   * How much more or less likely than the prior an enemy slot is a bomb,
   * judged from how it has moved around my proven big pieces. Both hints
   * count for more the more exposed the big piece is. The numbers are fitted
   * to how often such pieces really were bombs in computer-vs-computer games
   * (scripts/intent-study.ts).
   */
  bombLean(s: number): number {
    const c = this.closed[s], n = this.passes[s]
    if (!this.readsIntent || (c === 0 && n === 0 && this.chased[s] < 0 && !this.sheltered[s])) return 1
    const at = this.pos[this.enemyBase + s]
    // One sitting in a camp beside a big piece is a likelier bomb to begin with, and stays one however long it waits.
    const camped = c === 0 && at >= 0 && IS_CAMP[at] === 1
    let lean = camped && n > 0 ? 2.3 : this.sheltered[s] ? 1.9 : 1
    if (c > 0) lean = Math.max(1, 13 * this.closedOn[s] - 3.5) * (c === 1 ? 0.88 : 1.19)
    if (n > 0) lean *= (1 - 0.85 * this.passedOn[s]) * 0.75 ** (n - 1)
    // Chasing a piece too small to be worth a bomb is still, now and then, a bomb that took it for a big one.
    if (c === 0 && this.chased[s] >= 0 && this.chased[s] < SHI) lean *= 1 + 3 * 0.7 ** this.chasePasses[s]
    return Math.max(camped ? 0.7 : 0.15, lean)
  }

  /**
   * How much likelier than the prior an enemy slot is to outrank the piece of
   * mine it chased; 1 for a piece that chased nothing. Fitted like bombLean.
   */
  outrankLean(s: number): number {
    if (!this.readsIntent || this.chased[s] < 0) return 1
    return 1 + 5.5 * 0.55 ** this.chasePasses[s]
  }

  /** Enemy slots that have closed in on a proven big piece and may be a bomb waiting to strike. */
  stalkers(): number[] {
    const out: number[] = []
    for (let s = 0; s < P; s++) {
      if (this.closed[s] && this.bombLean(s) > 1 && this.pos[this.enemyBase + s] >= 0 && this.mask[s] & (1 << BOMB)) out.push(s)
    }
    return out
  }

  /** The stalkers that could strike my piece `id` next move on the board `cells`. */
  stalking(id: number, cells: Int8Array = this.cells): number[] {
    return this.stalkers().filter((s) => this.targets(s, cells).includes(id))
  }

  /** Per enemy slot and type: sampling weight (0 where the mask rules it out). */
  weights(mask: ArrayLike<number>, useHistory = true): Float32Array {
    const w = new Float32Array(P * NTYPES)
    // A piece that has sat still for a long time is more likely to be one that cannot move.
    const still = 1 + Math.min(1.5, this.plies / 60)
    for (let s = 0; s < P; s++) {
      const m = mask[s]
      const id = this.enemyBase + s
      const quiet = useHistory && !this.moved[id] && this.pos[id] >= 0
      const outrank = useHistory ? this.outrankLean(s) : 1
      const shy = useHistory && this.readsIntent && this.sheltered[s] ? 1.3 : 1
      for (let t = 0; t < NTYPES; t++) {
        if (!(m & (1 << t))) continue
        let v = prior[s * NTYPES + t] + 1e-4
        if (quiet && (t === MINE || t === FLAG)) v *= still
        if (useHistory && t === BOMB) v *= this.bombLean(s)
        if (t > this.chased[s] && t >= ENG) v *= outrank
        if (t >= SHI) v *= shy
        w[s * NTYPES + t] = v
      }
    }
    return w
  }

  /**
   * Draws `count` complete guesses of the enemy's piece types that agree with
   * everything observed. Each guess gives a type per enemy slot.
   * With `useHistory` off only the placement rules are used.
   */
  sample(count: number, rng: Rng, useHistory = true): Int8Array[] {
    const sets = useHistory ? this.scenarios : this.overlays
    if (sets.length === 0) return []
    const ws = sets.map((m) => this.weights(m, useHistory))
    // How much of the prior each arrangement keeps, slot by slot.
    const logs = ws.map((w) => {
      let sum = 0
      for (let s = 0; s < P; s++) {
        let row = 0
        for (let t = 0; t < NTYPES; t++) row += w[s * NTYPES + t]
        sum += Math.log(row)
      }
      return sum
    })
    const top = Math.max(...logs)
    const share = logs.map((l) => Math.exp(l - top))
    const total = share.reduce((a, b) => a + b, 0)
    const counts = sets.map(() => 0)
    for (let k = 0; k < count; k++) {
      let r = rng() * total, i = 0
      while (i < share.length - 1 && r >= share[i]) r -= share[i++]
      counts[i]++
    }
    const out: Int8Array[] = []
    sets.forEach((m, i) => counts[i] > 0 && this.chain(m, ws[i], counts[i], rng, out))
    for (let i = out.length - 1; i > 0; i--) {
      const j = (rng() * (i + 1)) | 0
      ;[out[i], out[j]] = [out[j], out[i]]
    }
    return out
  }

  /** Random walk over assignments allowed by `mask`, weighted by `w`; appends `count` of them to `out`. */
  private chain(mask: ArrayLike<number>, w: Float32Array, count: number, rng: Rng, out: Int8Array[]) {
    const cur = findAssignment(mask)
    if (!cur) return
    const free: number[] = []
    for (let s = 0; s < P; s++) if (mask[s] & (mask[s] - 1)) free.push(s)
    if (free.length < 2) {
      for (let k = 0; k < count; k++) out.push(cur.slice())
      return
    }
    const step = () => {
      const i = free[(rng() * free.length) | 0]
      const j = free[(rng() * free.length) | 0]
      if (i === j) return
      const ti = cur[i], tj = cur[j]
      if (rng() < 0.8) {
        if (ti === tj) return
        const a = w[i * NTYPES + tj] * w[j * NTYPES + ti]
        if (a === 0) return
        const b = w[i * NTYPES + ti] * w[j * NTYPES + tj]
        if (a >= b || rng() * b < a) {
          cur[i] = tj
          cur[j] = ti
        }
      } else {
        const k = free[(rng() * free.length) | 0]
        if (k === i || k === j) return
        const tk = cur[k]
        // rotate: i takes j's type, j takes k's, k takes i's
        const a = w[i * NTYPES + tj] * w[j * NTYPES + tk] * w[k * NTYPES + ti]
        if (a === 0) return
        const b = w[i * NTYPES + ti] * w[j * NTYPES + tj] * w[k * NTYPES + tk]
        if (a >= b || rng() * b < a) {
          cur[i] = tj
          cur[j] = tk
          cur[k] = ti
        }
      }
    }
    for (let n = 0; n < 600; n++) step()
    for (let k = 0; k < count; k++) {
      for (let n = 0; n < 120; n++) step()
      out.push(cur.slice())
    }
  }

  /** Probability of each type for each enemy slot, estimated from samples. */
  marginals(rng: Rng, samples = 400): Float32Array {
    const out = new Float32Array(P * NTYPES)
    const worlds = this.sample(samples, rng)
    for (const a of worlds) for (let s = 0; s < P; s++) out[s * NTYPES + a[s]] += 1 / worlds.length
    return out
  }

  /** A full-information position built from the observation plus one guess. */
  toWorld(guess: Int8Array): World {
    const type = this.type.slice()
    for (let s = 0; s < P; s++) type[this.enemyBase + s] = guess[s]
    return { cells: this.cells.slice(), pos: this.pos.slice(), type }
  }

  /** Own pieces as a world; enemy types stay -1. */
  ownWorld(): World {
    return { cells: this.cells, pos: this.pos, type: this.type }
  }
}

export { ALL_MASK, BOMB }
