// Plays games between two computer players and reports the score.
//   bun run scripts/selfplay.ts --a full --b plain --games 200 --workers 10
// Player names: random, greedy, plain, full, cheat. A name may carry
// depth and world count, e.g. full:3:12.
// --ta / --tb tune one player's reading of bomb threats, e.g.
//   --tb '{"intent":false,"risk":0,"expose":0}' turns it off for player B.
// --la / --lb change the layout scoring weights (layout.W) one player's
// setups are built with, e.g. --lb '{"backSmall":0}'.
import { AIConfig, chooseMove } from '../src/engine/ai'
import { Observation, setPrior } from '../src/engine/belief'
import { DRAW, Game } from '../src/engine/game'
import { STYLES, W, generateLayout } from '../src/engine/layout'
import { makeRng } from '../src/engine/rng'
import { BOMB, DEFAULT_RULES, ENG, MINE, SHI } from '../src/engine/rules'
import { existsSync, readFileSync } from 'node:fs'

const args = new Map<string, string>()
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i].replace(/^--/, ''), process.argv[i + 1])
const nameA = args.get('a') ?? 'full'
const nameB = args.get('b') ?? 'plain'
const games = Number(args.get('games') ?? 20)
const workers = Number(args.get('workers') ?? 1)
const seed = Number(args.get('seed') ?? 1)
const maxPlies = Number(args.get('plies') ?? 500)

// --prior off plays without the layout prior; --prior <file> uses another one.
const priorArg = args.get('prior') ?? 'on'
const priorPath = priorArg === 'on' || priorArg === 'off' ? new URL('../src/engine/prior.json', import.meta.url).pathname : priorArg
if (existsSync(priorPath) && priorArg !== 'off') setPrior(JSON.parse(readFileSync(priorPath, 'utf8')))

import { DEFAULT_WEIGHTS } from '../src/engine/search'
const weightsOf = (key: string) => ({ ...DEFAULT_WEIGHTS, ...JSON.parse(args.get(key) ?? '{}') })
const weightsA = weightsOf('wa'), weightsB = weightsOf('wb')
interface Tune { intent?: boolean; risk?: number; expose?: number; leak?: number }
const tuneA: Tune = JSON.parse(args.get('ta') ?? '{}'), tuneB: Tune = JSON.parse(args.get('tb') ?? '{}')
const layoutW = { ...W }
const layoutA: Partial<typeof W> = JSON.parse(args.get('la') ?? '{}'), layoutB: Partial<typeof W> = JSON.parse(args.get('lb') ?? '{}')

function config(name: string): AIConfig | null {
  const [kind, depth, worlds] = name.split(':')
  const d = depth ? Number(depth) : undefined, k = worlds ? Number(worlds) : undefined
  const base = { timeMs: 1e9, noise: 3 }
  switch (kind) {
    case 'random': return null
    case 'greedy': return { ...base, depth: d ?? 1, worlds: k ?? 8, inference: 'none' }
    case 'plain': return { ...base, depth: d ?? 2, worlds: k ?? 8, inference: 'none' }
    case 'full': return { ...base, depth: d ?? 2, worlds: k ?? 8, inference: 'full' }
    case 'cheat': return { ...base, depth: d ?? 2, worlds: 1, inference: 'cheat' }
  }
  throw new Error('unknown player ' + name)
}

/** bombed: per player, 师长-or-better pieces lost to an enemy bomb striking them, then lost by walking into one. */
/** mines: per player, enemy pieces that died on its mines, then its mines dug up. */
interface Result { winner: number; plies: number; ms: [number, number]; moves: [number, number]; bombed: [number, number, number, number]; mines: [number, number, number, number] }

/** Plays one game; player A takes side `aSide`. Returns the winner as 'a', 'b' or draw. */
function playGame(gameSeed: number, aSide: number): Result {
  const rng = makeRng(gameSeed)
  const layouts = [0, 1].map((s) => {
    Object.assign(W, layoutW, s === aSide ? layoutA : layoutB)
    return generateLayout(rng, STYLES[(rng() * 3) | 0])
  })
  const first = rng() < 0.5 ? 0 : 1
  const game = new Game(layouts[0], layouts[1], DEFAULT_RULES, first)
  const tunes = [0, 1].map((s) => (s === aSide ? tuneA : tuneB))
  const views = [0, 1].map((s) => {
    const o = new Observation(s, layouts[s], DEFAULT_RULES, first)
    o.readsIntent = tunes[s].intent ?? true
    return o
  })
  const cfgs = [0, 1].map((s) => {
    const c = config(s === aSide ? nameA : nameB)
    return c && { ...c, weights: s === aSide ? weightsA : weightsB, bombRisk: tunes[s].risk, exposeCost: tunes[s].expose, leakCost: tunes[s].leak }
  })
  const ms: [number, number] = [0, 0], moves: [number, number] = [0, 0]
  const bombed: [number, number, number, number] = [0, 0, 0, 0], mines: [number, number, number, number] = [0, 0, 0, 0]
  while (game.winner < 0 && game.plies < maxPlies) {
    const side = game.turn
    const legal = game.legalMoves()
    const cfg = cfgs[side]
    const t0 = performance.now()
    let move: number
    if (!cfg) move = legal[(rng() * legal.length) | 0]
    else move = chooseMove(views[side], cfg, rng, { legal, truth: cfg.inference === 'cheat' ? game.world : undefined }).move
    const who = side === aSide ? 0 : 1
    ms[who] += performance.now() - t0
    moves[who]++
    const def = game.world.cells[move & 63] - 1
    const at = game.world.type[game.world.cells[move >> 6] - 1], dt = def >= 0 ? game.world.type[def] : -1
    if (at === BOMB && dt >= SHI) bombed[(1 - who) * 2]++
    if (dt === BOMB && at >= SHI) bombed[who * 2 + 1]++
    if (dt === MINE) mines[(1 - who) * 2 + (at === ENG ? 1 : 0)]++
    const ev = game.play(move >> 6, move & 63)
    views[0].apply(ev)
    views[1].apply(ev)
  }
  const w = game.winner < 0 ? DRAW : game.winner
  return { winner: w === DRAW ? 2 : w === aSide ? 0 : 1, plies: game.plies, ms, moves, bombed, mines }
}

if (args.has('child')) {
  const from = Number(args.get('from')), to = Number(args.get('to'))
  for (let g = from; g < to; g++) console.log(JSON.stringify(playGame(seed * 100003 + g, g % 2)))
} else {
  const t0 = performance.now()
  const results: Result[] = []
  if (workers <= 1) {
    for (let g = 0; g < games; g++) results.push(playGame(seed * 100003 + g, g % 2))
  } else {
    const per = Math.ceil(games / workers)
    const procs = []
    for (let w = 0; w < workers; w++) {
      const from = w * per, to = Math.min(games, from + per)
      if (from >= to) break
      const argv = ['bun', 'run', import.meta.path, '--child', '1', '--a', nameA, '--b', nameB, '--seed', String(seed),
        '--from', String(from), '--to', String(to), '--plies', String(maxPlies), '--prior', args.get('prior') ?? 'on',
        '--wa', args.get('wa') ?? '{}', '--wb', args.get('wb') ?? '{}', '--ta', args.get('ta') ?? '{}', '--tb', args.get('tb') ?? '{}',
        '--la', args.get('la') ?? '{}', '--lb', args.get('lb') ?? '{}']
      procs.push(Bun.spawn(argv, { stdout: 'pipe', stderr: 'inherit' }))
    }
    for (const p of procs) {
      const text = await new Response(p.stdout).text()
      for (const line of text.split('\n')) if (line.trim()) results.push(JSON.parse(line))
    }
  }
  const n = results.length
  const a = results.filter((r) => r.winner === 0).length
  const b = results.filter((r) => r.winner === 1).length
  const d = n - a - b
  const avg = (f: (r: Result) => number) => results.reduce((s, r) => s + f(r), 0) / n
  const score = (a + d / 2) / n
  const se = Math.sqrt((score * (1 - score)) / n)
  console.log(`${nameA} vs ${nameB}: ${n} games  A wins ${a}  B wins ${b}  draws ${d}`)
  console.log(`A score ${(score * 100).toFixed(1)}% (+-${(se * 196).toFixed(1)})  decisive-game win rate ${(a / Math.max(1, a + b) * 100).toFixed(1)}%`)
  console.log(`big pieces lost to bombs per game: A struck ${avg((r) => r.bombed[0]).toFixed(2)} walked in ${avg((r) => r.bombed[1]).toFixed(2)}  B struck ${avg((r) => r.bombed[2]).toFixed(2)} walked in ${avg((r) => r.bombed[3]).toFixed(2)}`)
  console.log(`mines per game: enemy pieces lost on A's ${avg((r) => r.mines[0]).toFixed(2)}, A's dug up ${avg((r) => r.mines[1]).toFixed(2)}  on B's ${avg((r) => r.mines[2]).toFixed(2)}, B's dug up ${avg((r) => r.mines[3]).toFixed(2)}`)
  console.log(`avg plies ${avg((r) => r.plies).toFixed(0)}  ms/move A ${(avg((r) => r.ms[0] / Math.max(1, r.moves[0]))).toFixed(1)}  B ${(avg((r) => r.ms[1] / Math.max(1, r.moves[1]))).toFixed(1)}  wall ${((performance.now() - t0) / 1000).toFixed(0)}s`)
}
