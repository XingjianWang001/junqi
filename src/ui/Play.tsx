import { ArrowRight, ChevronLeft, ChevronRight, History, Hourglass, Lightbulb, LoaderCircle, SkipBack, SkipForward } from 'lucide-react'
import { Bar, IconButton } from './controls'
import { useEffect, useMemo, useRef, useState } from 'react'
import { LEVELS } from '../engine/ai'
import { DRAW, Game, GameEvent, flagSquare } from '../engine/game'
import { STYLES, generateLayout } from '../engine/layout'
import { makeRng } from '../engine/rng'
import { LOSE, Layout, NAMES, PIECES_PER_SIDE, WIN } from '../engine/rules'
import type { HintLine, ViewState } from '../engine/worker'
import { Arrow, BoardView, Tile } from './BoardView'
import { adviser, opponent } from './engineClient'
import { EnemyInfo, HintList, Inference, enemyTile } from './panels'
import { LEVEL_NAMES, Settings } from './settings'
import { PlaySave, clearPlay, savePlay } from './storage'

const P = PIECES_PER_SIDE
const rng = makeRng((Date.now() ^ 0x2545f491) >>> 0)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

interface Props {
  settings: Settings
  layout: Layout
  /** A saved game to pick up; when given it overrides settings and layout. */
  resume?: PlaySave
  onExit: () => void
  onAgain: () => void
}

function describe(ev: GameEvent, game: Game): string {
  const mine = ev.side === 0
  const parts: string[] = []
  if (ev.battle) {
    const myId = mine ? ev.id : ev.battle.defId
    const name = NAMES[game.world.type[myId]]
    const r = ev.battle.result
    if (mine) parts.push(r === WIN ? `你的${name}吃掉了对方一个子` : r === LOSE ? `你的${name}进攻失败，阵亡` : `你的${name}与对方同归于尽`)
    else parts.push(r === WIN ? `对方吃掉了你的${name}` : r === LOSE ? `对方进攻你的${name}失败，损失一子` : `对方与你的${name}同归于尽`)
  }
  for (const r of ev.reveal ?? []) parts.push(r.side === 0 ? '你的司令阵亡，军旗位置暴露' : '对方司令阵亡，军旗位置暴露')
  return parts.join('；')
}

function replay(s: PlaySave, upTo = s.moves.length): Game {
  const g = new Game(s.layout, s.aiLayout, s.rules, s.first)
  for (let i = 0; i < upTo; i++) g.play(s.moves[i] >> 6, s.moves[i] & 63)
  return g
}

export function Play({ settings, layout, resume, onExit, onAgain }: Props) {
  const session = useRef<{ game: Game; save: PlaySave }>()
  if (!session.current) {
    const save: PlaySave = resume ?? {
      layout,
      aiLayout: generateLayout(rng, STYLES[(rng() * 3) | 0], { triangle: settings.rules.triangleMines !== 'off' }),
      rules: settings.rules,
      first: settings.first === 'me' ? 0 : settings.first === 'ai' ? 1 : rng() < 0.5 ? 0 : 1,
      level: settings.level,
      moves: [],
      marks: {},
    }
    session.current = { game: replay(save), save }
  }
  const { game, save } = session.current
  const { rules, level, first } = save

  const [tick, setTick] = useState(0)
  const tickNow = useRef(0)
  tickNow.current = tick
  const [selected, setSelected] = useState(-1)
  const [message, setMessage] = useState('')
  const [thinking, setThinking] = useState(false)
  const [hint, setHint] = useState<HintLine[] | null>(null)
  const [hintPick, setHintPick] = useState(0)
  const [hintBusy, setHintBusy] = useState(false)
  const [inferOn, setInferOn] = useState(false)
  const [marg, setMarg] = useState<Float32Array | null>(null)
  const [info, setInfo] = useState(-1)
  const [marks, setMarks] = useState<Record<number, number>>(save.marks)
  /** While looking back over a finished game: how many moves have been played on the board shown. */
  const [reviewAt, setReviewAt] = useState<number | null>(null)

  const over = game.winner >= 0
  const myTurn = !over && game.turn === 0
  const view = (side: number): ViewState => ({
    side, layout: side === 0 ? save.layout : save.aiLayout, rules, first, events: game.history.slice(),
  })

  const play = (move: number) => {
    const ev = game.play(move >> 6, move & 63)
    save.moves.push(move)
    setMessage(describe(ev, game))
    setSelected(-1)
    setHint(null)
    setInfo(-1)
    setTick((t) => t + 1)
  }

  // keep the saved game in step so a reload loses nothing; a finished game is not kept
  useEffect(() => {
    save.marks = marks
    if (over) clearPlay()
    else savePlay(save)
  }, [tick, marks])

  // the computer's turn
  useEffect(() => {
    if (over || game.turn !== 1) return
    let live = true
    setThinking(true)
    const started = performance.now()
    opponent.ask({ kind: 'move', view: view(1), cfg: LEVELS[level], legal: game.legalMoves() }).then(async (res) => {
      const wait = 500 - (performance.now() - started)
      if (wait > 0) await sleep(wait)
      if (!live) return
      setThinking(false)
      if (res.move >= 0) play(res.move)
    })
    return () => { live = false }
  }, [tick])

  // keep the inference view current
  useEffect(() => {
    if (!inferOn || over) return
    let live = true
    adviser.ask({ kind: 'belief', view: view(0) }).then((res) => live && setMarg(res.marg))
    return () => { live = false }
  }, [tick, inferOn])

  useEffect(() => () => { opponent.reset(); adviser.reset() }, [])

  const legal = useMemo(() => (myTurn ? game.legalMoves() : []), [tick])
  const targets = useMemo(() => new Set(legal.filter((m) => m >> 6 === selected).map((m) => m & 63)), [legal, selected])

  const shown = useMemo(() => (reviewAt === null ? game : replay(save, reviewAt)), [reviewAt, tick])
  const enemyFlag = game.flagShown[1] ? flagSquare(game.world, 1) : -1
  const tiles = useMemo(() => {
    const t: (Tile | null)[] = new Array(60).fill(null)
    const w = shown.world
    for (let s = 0; s < 60; s++) {
      const id = w.cells[s] - 1
      if (id < 0) continue
      if (id < P) t[s] = { label: NAMES[w.type[id]], kind: 'own' }
      else if (over || s === enemyFlag) t[s] = { label: NAMES[w.type[id]], kind: 'enemy' }
      else t[s] = enemyTile(id - P, marks[id], marg, inferOn)
    }
    return t
  }, [tick, marks, inferOn, marg, over, shown])

  const tap = (square: number) => {
    if (over) return
    const id = game.world.cells[square] - 1
    if (selected >= 0 && targets.has(square)) return play((selected << 6) | square)
    if (id >= 0 && id < P) {
      setInfo(-1)
      return setSelected(myTurn && square !== selected && legal.some((m) => m >> 6 === square) ? square : -1)
    }
    setSelected(-1)
    setInfo(id >= P && id !== info ? id : -1)
  }

  const askHint = () => {
    if (!myTurn || hintBusy) return
    setHintBusy(true)
    setInfo(-1)
    const at = tick
    adviser.ask({ kind: 'hint', view: view(0), cfg: LEVELS.master, legal }).then((res) => {
      setHintBusy(false)
      if (at !== tickNow.current) return // the position moved on while this was being worked out
      setHint(res.lines)
      setHintPick(0)
    })
  }

  const arrows: Arrow[] = info < 0 && hint && hint.length ? [{ from: hint[hintPick].move >> 6, to: hint[hintPick].move & 63, main: true }] : []
  const lastEv = shown.history[shown.history.length - 1]
  const alive = (side: number) => {
    let n = 0
    for (let id = side * P; id < (side + 1) * P; id++) if (shown.world.pos[id] >= 0) n++
    return n
  }
  const status = over
    ? game.winner === DRAW ? '和棋' : game.winner === 0 ? '你赢了' : '你输了'
    : !myTurn ? '电脑思考中' : '轮到你'
  const total = save.moves.length

  return (
    <main className="app match">
      <Bar back={onExit} tools={<>
        <span className="level">{LEVEL_NAMES[level]}</span>
        <span className="count own" aria-label={`我方剩余 ${alive(0)} 子`}>{alive(0)}</span>
        <span className="count enemy" aria-label={`对方剩余 ${alive(1)} 子`}>{alive(1)}</span>
        <span className="clock" aria-label={`无吃子 ${shown.quietPlies} / ${rules.drawPlies}`}><Hourglass />{shown.quietPlies}/{rules.drawPlies}</span>
      </>}>{thinking && <LoaderCircle className="spin" />}{reviewAt !== null ? '复盘' : status}</Bar>
      <div className="boardwrap">
        <BoardView tiles={tiles} selected={info >= 0 ? game.world.pos[info] : selected} targets={targets} last={lastEv} arrows={arrows} onTap={over ? undefined : tap} />
      </div>
      <div className="panel">
        {(over || message) && <div role="status" className={`msg ${over ? 'result' : ''}`}>
          {reviewAt !== null ? `${reviewAt} / ${total} 步` : over ? game.reason : message}
        </div>}
        {info >= 0 && !over && (
          <EnemyInfo slot={info - P} marg={marg} showProbs={inferOn} mark={marks[info]} onClose={() => setInfo(-1)}
            onMark={(type) => { const m = { ...marks }; if (type === undefined) delete m[info]; else m[info] = type; setMarks(m) }} />
        )}
        {hint && info < 0 && <HintList lines={hint} pick={hintPick} onPick={setHintPick} />}
        {over && reviewAt !== null && (
          <div className="btns replay">
            <IconButton label="开头" disabled={reviewAt === 0} onClick={() => setReviewAt(0)}><SkipBack /></IconButton>
            <IconButton label="上一步" disabled={reviewAt === 0} onClick={() => setReviewAt(reviewAt - 1)}><ChevronLeft /></IconButton>
            <IconButton label="下一步" disabled={reviewAt === total} onClick={() => setReviewAt(reviewAt + 1)}><ChevronRight /></IconButton>
            <IconButton label="结尾" disabled={reviewAt === total} onClick={() => setReviewAt(total)}><SkipForward /></IconButton>
          </div>
        )}
        {over ? (
          <div className="btns">
            <button className="btn" aria-pressed={reviewAt !== null} onClick={() => setReviewAt(reviewAt === null ? total : null)}><History />复盘</button>
            <button className="btn primary" onClick={onAgain}>再来一局<ArrowRight /></button>
          </div>
        ) : (
          <div className="btns">
            <button className="btn primary" aria-busy={hintBusy} disabled={!myTurn || hintBusy} onClick={askHint}>
              {hintBusy ? <LoaderCircle className="spin" /> : <Lightbulb />}提示
            </button>
            <Inference active={inferOn} toggle={() => setInferOn(!inferOn)} />
          </div>
        )}
      </div>
    </main>
  )
}
