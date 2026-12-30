import { Observation, Rng } from './belief'
import { slotRow } from './board'
import { BOMB, BOTH, FLAG, LOSE, MINE, NTYPES, PIECES_PER_SIDE, TRIANGLES, WIN, resolve } from './rules'
import { DEFAULT_WEIGHTS, EvalWeights, MATE, Searcher, VAL } from './search'
import { World, listMoves } from './world'

export interface AIConfig {
  /** How many guesses of the hidden pieces to search. */
  worlds: number
  /** Deepest search in plies. */
  depth: number
  /** Thinking time limit in milliseconds. */
  timeMs: number
  /** Moves within this many points of the best are chosen between at random. */
  noise: number
  /** full: use everything observed; none: layout rules only; cheat: see the true position. */
  inference: 'full' | 'none' | 'cheat'
  /** Share of the expected loss charged for leaving a proven big piece within reach of a likely bomb. */
  bombRisk?: number
  /** Scale on the price of a big piece showing itself by winning a fight; 1 charges the measured rate. */
  exposeCost?: number
  /** Points charged per unit of mineLeak when a back piece moves for the first time. */
  leakCost?: number
  weights?: EvalWeights
}

export const LEVELS: Record<string, AIConfig> = {
  novice: { worlds: 4, depth: 1, timeMs: 300, noise: 45, inference: 'none' },
  normal: { worlds: 8, depth: 2, timeMs: 900, noise: 12, inference: 'full' },
  master: { worlds: 10, depth: 6, timeMs: 2500, noise: 3, inference: 'full' },
}

export interface Scored {
  move: number
  score: number
  /** For an attack: chance that my piece wins, loses, or both die. */
  odds?: [number, number, number]
}

export interface Choice {
  move: number
  ranked: Scored[]
  depth: number
  worlds: number
  nodes: number
}

export interface ChooseOptions {
  /** Root moves to consider; defaults to every move the pieces can make. */
  legal?: number[]
  /** The true position, for the cheating reference player. */
  truth?: World
}

const P = PIECES_PER_SIDE
const WINDOW = 260
/**
 * Chance that a big piece ends up struck by a bomb, per unit of exposure.
 * In computer-vs-computer games pieces that never won a fight were struck
 * 0.5% of the time, those at exposure 0.5, 0.7 and 0.9 about 24%, 34% and 43%.
 */
const STRUCK_PER_EXPOSURE = 0.5

export function chooseMove(obs: Observation, cfg: AIConfig, rng: Rng, opts: ChooseOptions = {}): Choice {
  const side = obs.side
  const root = opts.legal ?? listMoves(obs.ownWorld(), side)
  if (root.length === 0) return { move: -1, ranked: [], depth: 0, worlds: 0, nodes: 0 }

  let worlds: World[]
  if (cfg.inference === 'cheat' && opts.truth) worlds = [opts.truth]
  else worlds = obs.sample(cfg.worlds, rng, cfg.inference !== 'none').map((g) => obs.toWorld(g))
  if (worlds.length === 0) worlds = obs.sample(cfg.worlds, rng, false).map((g) => obs.toWorld(g))

  const searcher = new Searcher(obs.rules, cfg.weights ?? DEFAULT_WEIGHTS)
  searcher.deadline = performance.now() + cfg.timeMs
  const K = worlds.length, M = root.length
  // scores[w][m] at the deepest depth finished for that world
  let done: Float64Array[] = []
  let doneDepth = 0
  const need = Math.min(K, Math.max(3, Math.ceil(K / 2)))
  const prev: Float64Array[] = worlds.map(() => new Float64Array(M))

  for (let depth = 1; depth <= cfg.depth; depth++) {
    const layer: Float64Array[] = []
    for (let w = 0; w < K; w++) {
      searcher.load(worlds[w])
      const idx = root.map((_, i) => i)
      if (depth > 1) idx.sort((a, b) => prev[w][b] - prev[w][a])
      const scores = new Float64Array(M)
      let best = -Infinity
      for (const i of idx) {
        const s = searcher.scoreMove(side, root[i], depth, best - WINDOW)
        if (searcher.stopped) break
        scores[i] = s
        if (s > best) best = s
      }
      if (searcher.stopped) break
      layer.push(scores)
    }
    if (layer.length >= need || depth === 1) {
      // a first layer cut short still beats no answer
      if (layer.length > 0) {
        done = layer
        doneDepth = depth
      }
    }
    if (searcher.stopped) break
    for (let w = 0; w < K; w++) prev[w] = layer[w]
  }

  if (done.length === 0) {
    // not even one world at depth 1: fall back to a static look
    searcher.stopped = false
    searcher.deadline = Infinity
    searcher.load(worlds[0])
    done = [Float64Array.from(root, (m) => searcher.scoreMove(side, m, 1, -MATE * 2))]
    doneDepth = 1
  }

  const last = lastOwnMove(obs)
  // The few sampled positions price a bomb closing in on a proven big piece too coarsely, so the full estimate is charged as well.
  const charge = cfg.inference === 'full' ? cfg.bombRisk ?? 0.5 : 0
  const marg = charge > 0 && obs.stalkers().length > 0 ? obs.marginals(rng, 300) : null
  const expose = cfg.inference === 'full' ? (cfg.exposeCost ?? 1) * STRUCK_PER_EXPOSURE * (obs.bombsLeft() / 2) : 0
  // Hiding the mines stops mattering when nothing is happening: the charge fades between a quarter and three quarters of the draw clock.
  const idle = Math.min(1, Math.max(0, (2 * obs.quietPlies) / obs.rules.drawPlies - 0.5))
  const leak = cfg.inference === 'full' ? (cfg.leakCost ?? 800) * (1 - idle) * mineLeak(obs) : 0
  const ranked: Scored[] = root.map((move, i) => {
    let sum = 0
    for (const layer of done) sum += clamp(layer[i])
    let score = sum / done.length
    const from = move >> 6, to = move & 63
    const target = obs.cells[to] - 1
    let odds: [number, number, number] | undefined
    if (target >= 0) {
      odds = [0, 0, 0]
      const mine = obs.type[obs.cells[from] - 1]
      const seen = new Array(NTYPES).fill(0)
      for (const w of worlds) {
        const t = w.type[target]
        seen[t]++
        odds[resolve(mine, t, obs.rules, true)] += 1 / K
      }
      // Finding out what a piece is has value the search cannot see.
      if (VAL[mine] <= 70) score += 14 * (1 - Math.max(...seen) / K)
      // A big piece that wins tells the enemy it is big, and their bombs come looking for it.
      if (expose > 0 && VAL[mine] > VAL[BOMB]) {
        const id = obs.cells[from] - 1
        const shown = obs.exposureAfter(id, target - obs.enemyBase) - obs.exposure(id)
        score -= expose * odds[WIN] * shown * (VAL[mine] - VAL[BOMB])
      }
    } else if (last && last.from === to && last.to === from) {
      score -= 10 // shuffling back and forth
    }
    if (marg) score -= charge * bombRisk(obs, move, marg)
    if (leak > 0 && hidesMines(obs, obs.cells[from] - 1)) score -= leak
    return { move, score, odds }
  })
  ranked.sort((a, b) => b.score - a.score)

  let pick = ranked[0]
  if (cfg.noise > 0) {
    const pool = ranked.filter((r) => r.score >= ranked[0].score - cfg.noise)
    pick = pool[(rng() * pool.length) | 0]
  }
  return { move: pick.move, ranked, depth: doneDepth, worlds: done.length, nodes: searcher.nodes }
}

/** Does this piece of mine, by not having moved, still help hide where my mines are? */
function hidesMines(obs: Observation, id: number): boolean {
  if (obs.moved[id] || obs.pos[id] < 0) return false
  const slot = id - obs.side * P
  // Under the triangle rule the enemy only wonders about the five triangle squares.
  return obs.rules.triangleMines === 'off' ? slotRow(slot) >= 4 : TRIANGLES.some((t) => t.includes(slot))
}

/**
 * What the first move of a back piece gives away. A piece that moves is no
 * mine and no flag, so each one that leaves raises the chance that any other
 * unmoved back piece is. Returns that rise.
 */
function mineLeak(obs: Observation): number {
  let still = 0, decoys = 0
  const base = obs.side * P
  for (let id = base; id < base + P; id++) {
    if (!hidesMines(obs, id)) continue
    if (obs.type[id] === MINE || obs.type[id] === FLAG) still++
    else decoys++
  }
  return decoys > 0 && still > 0 ? still / (still + decoys - 1) - still / (still + decoys) : 0
}

/** Expected loss, after `move`, from stalkers striking my proven big pieces: chance of a bomb times what the trade costs. */
function bombRisk(obs: Observation, move: number, marg: ArrayLike<number>): number {
  const from = move >> 6, to = move & 63
  const cells = obs.cells.slice()
  const target = cells[to] - 1
  cells[to] = cells[from]
  cells[from] = 0
  let risk = 0
  const base = obs.side * P
  for (let id = base; id < base + P; id++) {
    if (!obs.proven(id)) continue
    for (const s of obs.stalking(id, cells)) {
      if (obs.enemyBase + s !== target) risk += marg[s * NTYPES + BOMB] * (VAL[obs.type[id]] - VAL[BOMB])
    }
  }
  return risk
}

/** Caps win/loss scores so they average sensibly, while still preferring the quicker win and the slower loss. */
const clamp = (s: number): number => {
  if (s > 20000) return 20000 + Math.max(0, s - (MATE - 100)) * 10
  if (s < -20000) return -20000 - Math.max(0, -s - (MATE - 100)) * 10
  return s
}

function lastOwnMove(obs: Observation): { from: number; to: number } | null {
  for (let i = obs.events.length - 1; i >= 0; i--) {
    const e = obs.events[i]
    if (e.side === obs.side) return e.battle ? null : e
  }
  return null
}

export { BOTH, LOSE, WIN, P }
