// Board geometry for two-player Junqi: 12 rows x 5 columns, 60 squares.
// Side 0 owns rows 6-11 (bottom), side 1 owns rows 0-5 (top).

export const ROWS = 12
export const COLS = 5
export const N = 60

export const sq = (r: number, c: number): number => r * COLS + c
export const rowOf = (i: number): number => (i / COLS) | 0
export const colOf = (i: number): number => i % COLS
/** Which side's half a square lies in. */
export const halfOf = (i: number): 0 | 1 => (i >= 30 ? 0 : 1)

const CAMP_RC = [
  [2, 1], [2, 3], [3, 2], [4, 1], [4, 3],
  [7, 1], [7, 3], [8, 2], [9, 1], [9, 3],
]
const HQ_RC = [[0, 1], [0, 3], [11, 1], [11, 3]]

export const IS_CAMP = new Uint8Array(N)
export const IS_HQ = new Uint8Array(N)
export const IS_RAIL = new Uint8Array(N)
for (const [r, c] of CAMP_RC) IS_CAMP[sq(r, c)] = 1
for (const [r, c] of HQ_RC) IS_HQ[sq(r, c)] = 1

const RAIL_ROWS = new Set([1, 5, 6, 10])

function railEdge(a: number, b: number): boolean {
  if (a > b) [a, b] = [b, a]
  const ra = rowOf(a), ca = colOf(a), rb = rowOf(b), cb = colOf(b)
  if (ra === rb && cb === ca + 1) return RAIL_ROWS.has(ra)
  if (ca === cb && rb === ra + 1) {
    if (ca === 0 || ca === 4) return ra >= 1 && ra <= 9
    if (ca === 2) return ra === 5
  }
  return false
}

function connected(a: number, b: number): boolean {
  const ra = rowOf(a), ca = colOf(a), rb = rowOf(b), cb = colOf(b)
  const dr = Math.abs(ra - rb), dc = Math.abs(ca - cb)
  if (dr + dc === 1) {
    if (halfOf(a) === halfOf(b)) return true
    // crossing the front line: only columns 0, 2, 4
    return ca === cb && (ca === 0 || ca === 2 || ca === 4)
  }
  if (dr === 1 && dc === 1) return IS_CAMP[a] === 1 || IS_CAMP[b] === 1
  return false
}

/** Every square reachable in one step (road or rail). */
export const ADJ: number[][] = []
/** Neighbours joined by a railway edge. */
export const RAIL_ADJ: number[][] = []
for (let a = 0; a < N; a++) {
  ADJ.push([])
  RAIL_ADJ.push([])
  for (let b = 0; b < N; b++) {
    if (a === b) continue
    if (connected(a, b)) ADJ[a].push(b)
    if (railEdge(a, b)) {
      RAIL_ADJ[a].push(b)
      IS_RAIL[a] = 1
    }
  }
}

/** For each square, the straight railway lines leaving it (nearest square first). */
export const RAIL_RAYS: number[][][] = []
const DIRS = [[-1, 0], [1, 0], [0, -1], [0, 1]]
for (let a = 0; a < N; a++) {
  const rays: number[][] = []
  for (const [dr, dc] of DIRS) {
    const ray: number[] = []
    let r = rowOf(a), c = colOf(a)
    for (;;) {
      const nr = r + dr, nc = c + dc
      if (nr < 0 || nr >= ROWS || nc < 0 || nc >= COLS) break
      if (!railEdge(sq(r, c), sq(nr, nc))) break
      ray.push(sq(nr, nc))
      r = nr
      c = nc
    }
    if (ray.length) rays.push(ray)
  }
  RAIL_RAYS.push(rays)
}

/** Shortest step distance between squares on an empty board (rail counted one square per step). */
export const DIST = new Uint8Array(N * N).fill(255)
for (let s = 0; s < N; s++) {
  DIST[s * N + s] = 0
  const queue = [s]
  for (let h = 0; h < queue.length; h++) {
    const a = queue[h]
    for (const b of ADJ[a]) {
      if (DIST[s * N + b] === 255) {
        DIST[s * N + b] = DIST[s * N + a] + 1
        queue.push(b)
      }
    }
  }
}

// ---- Local (per-side) layout coordinates -------------------------------
// Local row 0 is the front row next to the front line, row 5 is the back row.
// A layout lists the 25 non-camp squares of a half in local index order.

export const LOCAL_N = 30

export function localToGlobal(side: number, li: number): number {
  const lr = (li / COLS) | 0, lc = li % COLS
  return side === 0 ? sq(6 + lr, lc) : sq(5 - lr, 4 - lc)
}

export function globalToLocal(side: number, g: number): number {
  const r = rowOf(g), c = colOf(g)
  return side === 0 ? (r - 6) * COLS + c : (5 - r) * COLS + (4 - c)
}

/** Local indexes of the 25 squares pieces start on. */
export const SLOTS: number[] = []
/** Local index -> slot number, or -1 for a camp. */
export const SLOT_OF = new Int8Array(LOCAL_N).fill(-1)
for (let li = 0; li < LOCAL_N; li++) {
  if (!IS_CAMP[localToGlobal(0, li)]) {
    SLOT_OF[li] = SLOTS.length
    SLOTS.push(li)
  }
}

export const LOCAL_HQ = [5 * COLS + 1, 5 * COLS + 3]
export const slotRow = (slot: number): number => (SLOTS[slot] / COLS) | 0
export const slotCol = (slot: number): number => SLOTS[slot] % COLS
/** Global square on which the piece of this slot starts. */
export const slotSquare = (side: number, slot: number): number => localToGlobal(side, SLOTS[slot])
