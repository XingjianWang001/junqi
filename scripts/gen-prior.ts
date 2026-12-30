// Builds src/engine/prior.json: how often each piece type sits on each
// starting slot across layouts made by the generator. The engine uses it as
// the starting guess for the opponent's hidden pieces.
//   bun run scripts/gen-prior.ts [layouts] [output file]
import { STYLES, generateLayout, mirror } from '../src/engine/layout'
import { makeRng } from '../src/engine/rng'
import { NTYPES, PIECES_PER_SIDE, SHORT } from '../src/engine/rules'
import { writeFileSync } from 'node:fs'

const count = Number(process.argv[2] ?? 6000)
const rng = makeRng(20261229)
const table = new Array(PIECES_PER_SIDE * NTYPES).fill(0)
for (let n = 0; n < count; n++) {
  const layout = generateLayout(rng, STYLES[n % 3])
  // left and right are interchangeable, so count each layout with its mirror image
  for (const l of [layout, mirror(layout)]) l.forEach((t, s) => (table[s * NTYPES + t] += 0.5 / count))
}
const out = process.argv[3] ?? new URL('../src/engine/prior.json', import.meta.url).pathname
writeFileSync(out, JSON.stringify(table.map((v) => Math.round(v * 10000) / 10000)))
console.log('wrote', out)
// show one sample and the most likely type per slot
const sample = generateLayout(rng, 'balanced')
console.log('sample:', sample.map((t) => SHORT[t]).join(''))
