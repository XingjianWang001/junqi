// Checks every setup principle in layout.TERMS against self-play.
// Both sides get layouts of mixed quality (from random to fully optimised,
// generator exclusions off). For each term, among the games where the two
// sides score differently on it, the side scoring higher should win more
// often. A term that comes out "相反" is a principle that does not hold on
// this board and must be fixed or dropped.
//   bun run scripts/layout-study.ts --games 3000 --workers 10
//   bun run scripts/layout-study.ts --reuse 1     (score the last run's games again, e.g. by a new term)
import { chooseMove } from '../src/engine/ai'
import { Observation, setPrior } from '../src/engine/belief'
import { Game } from '../src/engine/game'
import { STYLES, TERMS, TermId, analyze, generateLayout } from '../src/engine/layout'
import { makeRng } from '../src/engine/rng'
import { DEFAULT_RULES } from '../src/engine/rules'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'

const args = new Map<string, string>()
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i].replace(/^--/, ''), process.argv[i + 1])
const games = Number(args.get('games') ?? 300)
const workers = Number(args.get('workers') ?? 1)
const seed = Number(args.get('seed') ?? 7)
const priorPath = new URL('../src/engine/prior.json', import.meta.url).pathname
if (existsSync(priorPath)) setPrior(JSON.parse(readFileSync(priorPath, 'utf8')))

const ids = Object.keys(TERMS) as TermId[]
const STEPS = [0, 40, 150, 500]
const cfg = { worlds: 8, depth: 2, timeMs: 1e9, noise: 3, inference: 'full' as const }

/** One game: returns the winner (0, 1, or 2 for a draw) and each side's term scores. */
function playGame(gameSeed: number) {
  const rng = makeRng(gameSeed)
  const layouts = [0, 1].map(() => generateLayout(rng, STYLES[(rng() * 3) | 0], { steps: STEPS[(rng() * STEPS.length) | 0], strict: false }))
  const first = rng() < 0.5 ? 0 : 1
  const game = new Game(layouts[0], layouts[1], DEFAULT_RULES, first)
  const views = [0, 1].map((s) => new Observation(s, layouts[s], DEFAULT_RULES, first))
  while (game.winner < 0 && game.plies < 500) {
    const move = chooseMove(views[game.turn], cfg, rng, { legal: game.legalMoves() }).move
    const ev = game.play(move >> 6, move & 63)
    views[0].apply(ev)
    views[1].apply(ev)
  }
  return { winner: game.winner < 0 ? 2 : game.winner, layouts }
}

/** The games keep their layouts, so a later run with --reuse scores them by whatever terms exist then. */
type Played = ReturnType<typeof playGame>
type Row = { winner: number; terms: Record<TermId, number>[] }
const scored = (games: Played[]): Row[] => games.map((g) => ({ winner: g.winner, terms: g.layouts.map((l) => analyze(l, 'balanced').terms) }))
if (args.has('reuse')) {
  report(scored(JSON.parse(readFileSync(new URL('./out/layout-study.json', import.meta.url).pathname, 'utf8'))))
} else if (args.has('child')) {
  for (let g = Number(args.get('from')); g < Number(args.get('to')); g++) console.log(JSON.stringify(playGame(seed * 7919 + g)))
} else {
  const rows: Played[] = []
  const per = Math.ceil(games / workers)
  const procs = []
  for (let w = 0; w < workers; w++) {
    const from = w * per, to = Math.min(games, from + per)
    if (from >= to) break
    procs.push(Bun.spawn(['bun', 'run', import.meta.path, '--child', '1', '--seed', String(seed), '--from', String(from), '--to', String(to)], { stdout: 'pipe', stderr: 'inherit' }))
  }
  for (const p of procs) {
    for (const line of (await new Response(p.stdout).text()).split('\n')) if (line.trim()) rows.push(JSON.parse(line))
  }
  mkdirSync(new URL('./out/', import.meta.url).pathname, { recursive: true })
  writeFileSync(new URL('./out/layout-study.json', import.meta.url).pathname, JSON.stringify(rows))
  report(scored(rows))
}

/**
 * Layout quality makes the terms move together, so each is judged with the
 * others held fixed: a logistic regression of "side 0 won" on the difference
 * in every term's score. z is the coefficient over its standard error;
 * beyond +-2 the term's effect is distinguishable from chance.
 */
function report(rows: Row[]) {
  const data = rows.filter((r) => r.winner !== 2)
  const K = ids.length
  const scale = ids.map((id) => {
    const d = data.map((r) => r.terms[0][id] - r.terms[1][id])
    return Math.sqrt(d.reduce((s, v) => s + v * v, 0) / d.length) || 1
  })
  const X = data.map((r) => ids.map((id, k) => (r.terms[0][id] - r.terms[1][id]) / scale[k]))
  const y = data.map((r) => (r.winner === 0 ? 1 : 0))
  let beta = new Array(K).fill(0)
  let cov: number[][] = []
  for (let iter = 0; iter < 25; iter++) {
    const grad = new Array(K).fill(0)
    const H = Array.from({ length: K }, () => new Array(K).fill(0))
    for (let i = 0; i < X.length; i++) {
      const z = X[i].reduce((s, v, k) => s + v * beta[k], 0)
      const p = 1 / (1 + Math.exp(-z))
      for (let a = 0; a < K; a++) {
        grad[a] += (y[i] - p) * X[i][a]
        for (let b = 0; b < K; b++) H[a][b] += p * (1 - p) * X[i][a] * X[i][b]
      }
    }
    for (let a = 0; a < K; a++) H[a][a] += 1e-6
    cov = invert(H)
    beta = beta.map((v, a) => v + cov[a].reduce((s, c, b) => s + c * grad[b], 0))
  }
  const table = ids.map((id, k) => {
    const z = beta[k] / Math.sqrt(cov[k][k])
    const differ = data.filter((r) => r.terms[0][id] !== r.terms[1][id]).length
    const verdict = differ < 150 ? '样本不足' : z > 2 ? '成立' : z < -2 ? '相反' : '看不出差别'
    return { 原则: TERMS[id].what, 依据: TERMS[id].basis, 有差别的局数: differ, 系数: beta[k].toFixed(3), z: z.toFixed(1), 结论: verdict }
  })
  console.log(`${rows.length} games, ${rows.length - data.length} draws`)
  console.table(table)
}

function invert(m: number[][]): number[][] {
  const n = m.length
  const a = m.map((row, i) => [...row, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))])
  for (let c = 0; c < n; c++) {
    let piv = c
    for (let r = c + 1; r < n; r++) if (Math.abs(a[r][c]) > Math.abs(a[piv][c])) piv = r
    ;[a[c], a[piv]] = [a[piv], a[c]]
    const d = a[c][c]
    for (let j = 0; j < 2 * n; j++) a[c][j] /= d
    for (let r = 0; r < n; r++) {
      if (r === c) continue
      const f = a[r][c]
      if (f !== 0) for (let j = 0; j < 2 * n; j++) a[r][j] -= f * a[c][j]
    }
  }
  return a.map((row) => row.slice(n))
}
