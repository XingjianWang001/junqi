import { ADJ, IS_CAMP, IS_HQ, IS_RAIL, N, RAIL_ADJ, RAIL_RAYS, slotSquare } from './board'
import { ENG, FLAG, Layout, MINE, PIECES_PER_SIDE } from './rules'

// Piece ids: 0..24 belong to side 0, 25..49 to side 1. A piece's id is its
// starting slot, so ids never reveal the piece type.
export const NP = 50
export const sideOf = (id: number): 0 | 1 => (id < PIECES_PER_SIDE ? 0 : 1)

/** A position where every piece type is known (or assumed). */
export interface World {
  /** piece id + 1 on each square, 0 when empty */
  cells: Int8Array
  /** type per piece id; -1 when unknown to the holder */
  type: Int8Array
  /** square per piece id; -1 when removed */
  pos: Int8Array
}

export function emptyWorld(): World {
  return { cells: new Int8Array(N), type: new Int8Array(NP).fill(-1), pos: new Int8Array(NP).fill(-1) }
}

export function cloneWorld(w: World): World {
  return { cells: w.cells.slice(), type: w.type.slice(), pos: w.pos.slice() }
}

export function worldFromLayouts(l0: Layout, l1: Layout): World {
  const w = emptyWorld()
  for (let side = 0; side < 2; side++) {
    const layout = side === 0 ? l0 : l1
    for (let slot = 0; slot < PIECES_PER_SIDE; slot++) {
      const id = side * PIECES_PER_SIDE + slot
      const s = slotSquare(side, slot)
      w.cells[s] = id + 1
      w.pos[id] = s
      w.type[id] = layout[slot]
    }
  }
  return w
}

export const encodeMove = (from: number, to: number): number => (from << 6) | to
export const moveFrom = (m: number): number => m >> 6
export const moveTo = (m: number): number => m & 63

const visited = new Uint8Array(N)
const queue = new Int8Array(N)

/**
 * Appends the destinations of the piece on `from` to `out` starting at `n`
 * and returns the new length. `engineer` selects railway turning.
 * A destination is an empty square or an enemy piece outside a camp.
 */
export function genDest(cells: Int8Array, from: number, side: number, engineer: boolean, out: Int32Array | number[], n: number): number {
  const start = n
  const adj = ADJ[from]
  for (let i = 0; i < adj.length; i++) {
    const to = adj[i]
    const c = cells[to]
    if (c === 0) out[n++] = to
    else if (sideOf(c - 1) !== side && !IS_CAMP[to]) out[n++] = to
  }
  if (!IS_RAIL[from]) return n
  if (engineer) {
    visited.fill(0)
    visited[from] = 1
    // one-step neighbours are already listed
    for (let i = start; i < n; i++) visited[out[i]] = 2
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
          if (visited[b] === 0) out[n++] = b
          visited[b] = 1
          queue[tail++] = b
        } else {
          if (visited[b] === 0 && sideOf(c - 1) !== side) out[n++] = b
          visited[b] = 1
        }
      }
    }
    return n
  }
  const rays = RAIL_RAYS[from]
  for (let r = 0; r < rays.length; r++) {
    const ray = rays[r]
    for (let i = 0; i < ray.length; i++) {
      const to = ray[i]
      const c = cells[to]
      if (c === 0) {
        if (i > 0) out[n++] = to
      } else {
        if (i > 0 && sideOf(c - 1) !== side) out[n++] = to
        break
      }
    }
  }
  return n
}

/** True when a piece of this type on this square may move at all. */
export const mobile = (type: number, square: number): boolean => type !== FLAG && type !== MINE && !IS_HQ[square]

/** All moves for `side` as encoded from/to pairs. Pieces of unknown type are skipped. */
export function genMoves(w: World, side: number, out: Int32Array | number[] = [], n = 0): number {
  const base = side * PIECES_PER_SIDE
  const tmp = scratch
  for (let id = base; id < base + PIECES_PER_SIDE; id++) {
    const from = w.pos[id]
    if (from < 0) continue
    const t = w.type[id]
    if (t < 0 || !mobile(t, from)) continue
    const k = genDest(w.cells, from, side, t === ENG, tmp, 0)
    for (let i = 0; i < k; i++) out[n++] = encodeMove(from, tmp[i])
  }
  return n
}
const scratch = new Int32Array(N)

export function listMoves(w: World, side: number): number[] {
  const out: number[] = []
  genMoves(w, side, out, 0)
  return out
}

/** Could a piece that is not an engineer have made this move? */
export function plainMovePossible(cells: Int8Array, from: number, to: number): boolean {
  if (ADJ[from].includes(to)) return true
  for (const ray of RAIL_RAYS[from]) {
    const k = ray.indexOf(to)
    if (k < 0) continue
    for (let i = 0; i < k; i++) if (cells[ray[i]] !== 0) return false
    return true
  }
  return false
}
