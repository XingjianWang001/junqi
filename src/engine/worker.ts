/// <reference lib="webworker" />
// Runs the engine off the main thread. Every request carries the whole
// public history, so the worker keeps no state between requests.
import { AIConfig, Scored, chooseMove } from './ai'
import { Observation, setPrior } from './belief'
import { battleOdds, explain } from './explain'
import type { GameEvent } from './game'
import { makeRng } from './rng'
import type { Layout, Rules } from './rules'
import prior from './prior.json'

setPrior(prior as number[])
const rng = makeRng((Date.now() ^ 0x9e3779b9) >>> 0)

export interface ViewState {
  side: number
  layout: Layout
  rules: Rules
  first: number
  events: GameEvent[]
}
export type Request =
  | { id: number; kind: 'move'; view: ViewState; cfg: AIConfig; legal?: number[] }
  | { id: number; kind: 'hint'; view: ViewState; cfg: AIConfig; legal?: number[] }
  | { id: number; kind: 'belief'; view: ViewState }
export interface HintLine { move: number; score: number; odds?: [number, number, number]; text: string }
export type Response =
  | { id: number; kind: 'move'; move: number; depth: number; worlds: number }
  | { id: number; kind: 'hint'; lines: HintLine[]; depth: number; worlds: number; contradictions: number[] }
  | { id: number; kind: 'belief'; marg: Float32Array; contradictions: number[] }

function build(v: ViewState): Observation {
  const obs = new Observation(v.side, v.layout, v.rules, v.first)
  for (const ev of v.events) obs.apply(ev)
  return obs
}

self.onmessage = (e: MessageEvent<Request>) => {
  const req = e.data
  const obs = build(req.view)
  let res: Response
  if (req.kind === 'belief') {
    res = { id: req.id, kind: 'belief', marg: obs.marginals(rng, 500), contradictions: obs.contradictions }
  } else {
    const choice = chooseMove(obs, req.cfg, rng, { legal: req.legal })
    if (req.kind === 'move') {
      res = { id: req.id, kind: 'move', move: choice.move, depth: choice.depth, worlds: choice.worlds }
    } else {
      const marg = obs.marginals(rng, 600)
      const lines = choice.ranked.slice(0, 3).map((s: Scored) => {
        const line = { ...s, odds: battleOdds(obs, marg, s.move) }
        return { ...line, text: explain(obs, marg, line) }
      })
      res = { id: req.id, kind: 'hint', lines, depth: choice.depth, worlds: choice.worlds, contradictions: obs.contradictions }
    }
  }
  ;(self as unknown as Worker).postMessage(res)
}
