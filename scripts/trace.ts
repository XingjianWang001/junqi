// Prints one computer-vs-computer game move by move, with the true piece types.
import { chooseMove } from '../src/engine/ai'
import { Observation, setPrior } from '../src/engine/belief'
import { Game } from '../src/engine/game'
import { generateLayout } from '../src/engine/layout'
import { makeRng } from '../src/engine/rng'
import { DEFAULT_RULES, SHORT } from '../src/engine/rules'
import { readFileSync } from 'node:fs'
setPrior(JSON.parse(readFileSync(new URL('../src/engine/prior.json', import.meta.url).pathname, 'utf8')))
const seed = Number(process.argv[2] ?? 1), depth = Number(process.argv[3] ?? 3)
const rng = makeRng(seed)
const layouts = [generateLayout(rng), generateLayout(rng)]
const game = new Game(layouts[0], layouts[1], DEFAULT_RULES, 0)
const views = [0, 1].map((s) => new Observation(s, layouts[s], DEFAULT_RULES, 0))
const name = (s: number) => `${(s / 5) | 0}${s % 5}`
const show = () => {
  for (let r = 0; r < 12; r++) {
    let line = ''
    for (let c = 0; c < 5; c++) {
      const id = game.world.cells[r * 5 + c] - 1
      line += id < 0 ? ' . ' : (id < 25 ? ' ' : '*') + SHORT[game.world.type[id]]
    }
    console.log(line)
  }
}
show()
const res = ['吃', '死', '同归于尽']
while (game.winner < 0 && game.plies < 400) {
  const side = game.turn
  const c = chooseMove(views[side], { worlds: 8, depth, timeMs: 1e9, noise: 3, inference: 'full' }, rng, { legal: game.legalMoves() })
  const from = c.move >> 6, to = c.move & 63
  const t = game.world.type[game.world.cells[from] - 1]
  const vt = game.world.cells[to] ? SHORT[game.world.type[game.world.cells[to] - 1]] : ''
  const ev = game.play(from, to)
  views[0].apply(ev)
  views[1].apply(ev)
  console.log(`${game.plies}. ${side ? '*' : ' '}${SHORT[t]} ${name(from)}-${name(to)} ${ev.battle ? res[ev.battle.result] + vt : ''} ${ev.reveal ? '亮旗' : ''} [${c.ranked[0].score.toFixed(0)}]`)
}
show()
console.log('winner', game.winner, game.reason)
