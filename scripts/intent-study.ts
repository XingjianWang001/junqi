// Checks the bomb-threat reading against the truth in computer-vs-computer games:
// of the pieces that closed in on a proven big piece (or passed up a strike on
// one), how many really were bombs, next to what the engine thought without
// that hint. Prints the multiplier on the bomb odds that would match.
//   bun run scripts/intent-study.ts --games 2000 --workers 10
import { chooseMove } from '../src/engine/ai'
import { Observation, setPrior } from '../src/engine/belief'
import { IS_CAMP } from '../src/engine/board'
import { Game } from '../src/engine/game'
import { STYLES, generateLayout } from '../src/engine/layout'
import { makeRng } from '../src/engine/rng'
import { BOMB, DEFAULT_RULES, NTYPES, PIECES_PER_SIDE } from '../src/engine/rules'
import { readFileSync } from 'node:fs'

const args = new Map<string, string>()
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i].replace(/^--/, ''), process.argv[i + 1])
const games = Number(args.get('games') ?? 200)
const workers = Number(args.get('workers') ?? 1)
setPrior(JSON.parse(readFileSync(new URL('../src/engine/prior.json', import.meta.url).pathname, 'utf8')))

/** how it closed in (0 never, 1 into a camp, 2 in the open), strikes passed up since, in a camp now, engine's bomb chance without the hint, truly a bomb, exposure of the big piece it can strike, engine's bomb chance with the hint */
type Row = [number, number, boolean, number, boolean, number, number]
const P = PIECES_PER_SIDE

function playGame(seed: number): Row[] {
  const rng = makeRng(seed)
  const layouts = [0, 1].map(() => generateLayout(rng, STYLES[(rng() * 3) | 0]))
  const first = rng() < 0.5 ? 0 : 1
  const game = new Game(layouts[0], layouts[1], DEFAULT_RULES, first)
  // The players ignore the hint, so their play is not shaped by it; the watchers only detect it.
  const plain = (s: number) => {
    const o = new Observation(s, layouts[s], DEFAULT_RULES, first)
    o.readsIntent = false
    return o
  }
  const players = [0, 1].map(plain)
  const watchers = [0, 1].map((s) => new Observation(s, layouts[s], DEFAULT_RULES, first))
  const rows: Row[] = []
  while (game.winner < 0 && game.plies < 500) {
    const side = game.turn
    const move = chooseMove(players[side], { worlds: 8, depth: 2, timeMs: 1e9, noise: 3, inference: 'full', bombRisk: 0 }, rng, { legal: game.legalMoves() }).move
    const ev = game.play(move >> 6, move & 63)
    for (const s of [0, 1]) {
      const w = watchers[s]
      const closed = w.closed.slice(), passes = w.passes.slice()
      players[s].apply(ev)
      w.apply(ev)
      let marg: Float32Array | null = null, hinted: Float32Array | null = null
      for (let e = 0; e < P; e++) {
        if (w.closed[e] === closed[e] && w.passes[e] === passes[e]) continue
        const id = w.enemyBase + e
        if (w.pos[id] < 0) continue
        marg ??= players[s].marginals(rng, 400)
        hinted ??= w.marginals(rng, 400)
        rows.push([w.closed[e], Math.min(w.passes[e], 5), IS_CAMP[w.pos[id]] === 1, marg[e * NTYPES + BOMB], game.world.type[id] === BOMB, Math.max(0, ...w.targets(e).map((t) => w.exposure(t))), hinted[e * NTYPES + BOMB]])
      }
    }
  }
  return rows
}

if (args.has('child')) {
  for (let g = Number(args.get('from')); g < Number(args.get('to')); g++) console.log(JSON.stringify(playGame(7919 * 100003 + g)))
} else {
  const per = Math.ceil(games / workers)
  const procs = []
  for (let w = 0; w < workers; w++) {
    const from = w * per, to = Math.min(games, from + per)
    if (from < to) procs.push(Bun.spawn(['bun', 'run', import.meta.path, '--child', '1', '--from', String(from), '--to', String(to)], { stdout: 'pipe', stderr: 'inherit' }))
  }
  const rows: Row[] = []
  for (const p of procs) for (const line of (await new Response(p.stdout).text()).split('\n')) if (line.trim()) rows.push(...JSON.parse(line))

  const report = (label: string, set: Row[]) => {
    const n = set.length
    if (n === 0) return console.log(`${label}: none`)
    const hits = set.filter((r) => r[4]).length
    const guess = set.reduce((a, r) => a + r[3], 0) / n
    // the multiplier on the bomb odds that makes the engine's estimate add up to the truth
    let lo = 0.01, hi = 100
    for (let i = 0; i < 60; i++) {
      const k = Math.sqrt(lo * hi)
      const sum = set.reduce((a, r) => a + (k * r[3]) / (1 - r[3] + k * r[3]), 0)
      if (sum < hits) lo = k
      else hi = k
    }
    const rate = hits / n, se = Math.sqrt((rate * (1 - rate)) / n)
    console.log(`${label}: ${n} cases  really a bomb ${(rate * 100).toFixed(1)}% (+-${(se * 196).toFixed(1)})  engine without the hint ${(guess * 100).toFixed(1)}%, with it ${((set.reduce((a, r) => a + r[6], 0) / n) * 100).toFixed(1)}%  multiplier that would match ${lo.toFixed(2)}`)
  }
  console.log(`${games} games`)
  // Does it matter how sure the enemy can be that the piece is big?
  const bands: [string, number, number][] = [['under 0.4', 0, 0.4], ['0.4 to 0.6', 0.4, 0.6], ['0.6 to 0.8', 0.6, 0.8], ['0.8 and up', 0.8, 2]]
  for (const [name, lo, hi] of bands) {
    const band = rows.filter((r) => r[5] >= lo && r[5] < hi)
    report(`exposure ${name}: just closed in`, band.filter((r) => r[0] > 0 && r[1] === 0))
    report(`exposure ${name}: never closed in, first strike passed up, in the open`, band.filter((r) => r[0] === 0 && r[1] === 1 && !r[2]))
  }
  const how = ['never closed in', 'closed in, into a camp', 'closed in, in the open']
  for (let c = 0; c < 3; c++) {
    for (let n = 0; n <= 5; n++) {
      if (c === 0 && n === 0) continue
      const set = rows.filter((r) => r[0] === c && r[1] === n)
      if (c > 0) report(`${how[c]}, passed up ${n}${n === 5 ? '+' : ''}`, set)
      else {
        report(`${how[c]}, passed up ${n}${n === 5 ? '+' : ''}, sitting in a camp`, set.filter((r) => r[2]))
        report(`${how[c]}, passed up ${n}${n === 5 ? '+' : ''}, in the open`, set.filter((r) => !r[2]))
      }
    }
  }
}
