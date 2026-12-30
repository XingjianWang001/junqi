import { ArrowLeftRight, Check, Flag, Footprints, Home, Hourglass, LoaderCircle, Pencil, Trash2, Undo2 } from 'lucide-react'
import { Bar, IconButton } from './controls'
import { useEffect, useMemo, useState } from 'react'
import { LEVELS } from '../engine/ai'
import { Observation } from '../engine/belief'
import { IS_HQ, sq } from '../engine/board'
import type { GameEvent } from '../engine/game'
import { BOTH, BattleResult, ENG, FLAG, LOSE, MINE, NAMES, PIECES_PER_SIDE, SILING, WIN } from '../engine/rules'
import { genDest, mobile } from '../engine/world'
import type { HintLine } from '../engine/worker'
import { Arrow, BoardView, Tile } from './BoardView'
import { adviser } from './engineClient'
import { EnemyInfo, HintList, Inference, enemyTile } from './panels'
import type { Settings } from './settings'
import { AdvisorSave, saveAdvisor } from './storage'

const P = PIECES_PER_SIDE

interface Props {
  settings: Settings
  save: AdvisorSave
  onExit: () => void
}

/** A battle waiting for the player to say how it went, or whether a flag was shown. */
interface Pending {
  ev: GameEvent
  stage: 'battle' | 'reveal'
}

function describe(ev: GameEvent, obs: Observation, n: number): string {
  if (ev.edit) return `第 ${n} 条：手动修正`
  const who = ev.side === 0 ? '我方' : '对方'
  if (!ev.battle) return `第 ${n} 条：${who}走子`
  const mine = ev.side === 0 ? ev.id : ev.battle.defId
  return `第 ${n} 条：${who}进攻，涉及我的${NAMES[obs.type[mine]]}`
}

export function Advisor({ settings, save, onExit }: Props) {
  const { layout, rules, first } = save
  const [events, setEvents] = useState(save.events)
  const [marks, setMarks] = useState(save.marks)
  const [ended, setEnded] = useState(save.ended)
  const [selected, setSelected] = useState(-1)
  const [pending, setPending] = useState<Pending | null>(null)
  const [fixing, setFixing] = useState(false)
  const [inferOn, setInferOn] = useState(true)
  const [marg, setMarg] = useState<Float32Array | null>(null)
  const [hint, setHint] = useState<HintLine[] | null>(null)
  const [hintPick, setHintPick] = useState(0)
  const [hintBusy, setHintBusy] = useState(false)

  // The whole position is rebuilt from the entries each time, so undo is just dropping the last one.
  const obs = useMemo(() => {
    const o = new Observation(0, layout, rules, first)
    for (const e of events) o.apply(e)
    return o
  }, [events])
  const myTurn = obs.turn === 0

  useEffect(() => saveAdvisor({ layout, rules, first, events, marks, ended }), [events, marks, ended])

  // After every entry: refresh the inference, and on my turn work out a suggestion straight away.
  useEffect(() => {
    adviser.reset()
    setHint(null)
    setHintBusy(false)
    if (ended) return
    let live = true
    const view = { side: 0, layout, rules, first, events }
    adviser.ask({ kind: 'belief', view }).then((r) => live && setMarg(r.marg))
    if (myTurn) {
      setHintBusy(true)
      adviser.ask({ kind: 'hint', view, cfg: { ...LEVELS.master, timeMs: settings.thinkMs } }).then((r) => {
        if (!live) return
        setHintBusy(false)
        setHint(r.lines)
        setHintPick(0)
      })
    }
    return () => { live = false }
  }, [events, ended])
  useEffect(() => () => adviser.reset(), [])

  const selId = selected >= 0 ? obs.cells[selected] - 1 : -1
  const targets = useMemo(() => {
    const out: number[] = []
    if (selId < 0 || ended) return new Set<number>()
    if (fixing) {
      for (let s = 0; s < 60; s++) if (obs.cells[s] === 0) out.push(s)
    } else if (selId < P) {
      if (myTurn && mobile(obs.type[selId], selected)) genDest(obs.cells, selected, 0, obs.type[selId] === ENG, out, 0)
    } else if (!myTurn && !IS_HQ[selected] && obs.mask[selId - P] & ~((1 << FLAG) | (1 << MINE))) {
      // any type it might be: an engineer's reach covers every other piece's
      genDest(obs.cells, selected, 1, true, out, 0)
    }
    return new Set(out)
  }, [selected, obs, fixing, ended])

  const commit = (ev: GameEvent) => {
    setEvents([...events, ev])
    setSelected(-1)
    setPending(null)
  }

  const attempt = (from: number, to: number) => {
    const id = obs.cells[from] - 1, defId = obs.cells[to] - 1
    const side = id < P ? 0 : 1
    const ev: GameEvent = { side, id, from, to }
    if (defId < 0) return commit(ev)
    if (side === 1 && obs.type[defId] === FLAG) {
      commit({ ...ev, battle: { defId, result: WIN } })
      return setEnded('lose')
    }
    if (side === 0 && obs.enemyFlag === to) {
      commit({ ...ev, battle: { defId, result: WIN } })
      return setEnded('win')
    }
    setSelected(-1)
    setPending({ ev: { ...ev, battle: { defId, result: WIN } }, stage: 'battle' })
  }

  /** Enemy types that fit this result, given what was already known about the piece. */
  const fits = (ev: GameEvent, result: BattleResult): number => {
    const mineId = ev.side === 0 ? ev.id : ev.battle!.defId
    const theirId = ev.side === 0 ? ev.battle!.defId : ev.id
    return obs.mask[theirId - P] & obs.battleTypes(ev.side === 1, obs.type[mineId], result)
  }

  const onResult = (result: BattleResult, tookFlag = false) => {
    const ev: GameEvent = { ...pending!.ev, battle: { defId: pending!.ev.battle!.defId, result } }
    if (tookFlag) {
      commit(ev)
      return setEnded('win')
    }
    const mineId = ev.side === 0 ? ev.id : ev.battle!.defId
    const mineDied = ev.side === 0 ? result !== WIN : result !== LOSE
    const theirsDied = ev.side === 0 ? result !== LOSE : result !== WIN
    if (rules.revealFlagOnCommanderDeath) {
      if (mineDied && obs.type[mineId] === SILING) {
        const flagId = [...obs.type].findIndex((t, id) => id < P && t === FLAG)
        ev.reveal = [{ side: 0, pos: obs.pos[flagId] }]
      }
      // only ask about the enemy flag when the piece that died could have been their commander
      if (theirsDied && obs.enemyFlag < 0 && fits(ev, result) & (1 << SILING)) return setPending({ ev, stage: 'reveal' })
    }
    commit(ev)
  }

  const onReveal = (pos: number) => {
    const ev = pending!.ev
    commit(pos < 0 ? ev : { ...ev, reveal: [...(ev.reveal ?? []), { side: 1, pos }] })
  }

  const tap = (square: number) => {
    if (ended || pending) return
    const id = obs.cells[square] - 1
    if (fixing) {
      if (selId >= 0 && id < 0) return commit({ side: 0, id: selId, from: selected, to: square, edit: 'move' })
      return setSelected(id >= 0 && square !== selected ? square : -1)
    }
    if (selected >= 0 && targets.has(square)) return attempt(selected, square)
    if (id < 0 || square === selected) return setSelected(-1)
    // my own pieces can be picked up on my turn; enemy pieces at any time (to move them, or to look at them)
    setSelected(id >= P || myTurn ? square : -1)
  }

  const undo = () => {
    setEvents(events.slice(0, -1))
    setEnded(undefined)
    setSelected(-1)
    setPending(null)
  }

  const tiles = useMemo(() => {
    const t: (Tile | null)[] = new Array(60).fill(null)
    for (let s = 0; s < 60; s++) {
      const id = obs.cells[s] - 1
      if (id < 0) continue
      if (id < P) t[s] = { label: NAMES[obs.type[id]], kind: 'own' }
      else if (s === obs.enemyFlag) t[s] = { label: '军旗', kind: 'enemy' }
      else t[s] = enemyTile(id - P, marks[id], marg, inferOn)
    }
    return t
  }, [obs, marks, marg, inferOn])

  let last: GameEvent | undefined
  for (let i = events.length - 1; i >= 0 && !last; i--) if (!events[i].edit) last = events[i]
  const arrows: Arrow[] = hint && hint.length && myTurn && !pending && !fixing
    ? [{ from: hint[hintPick].move >> 6, to: hint[hintPick].move & 63, main: true }]
    : []
  const clash = obs.contradictions[obs.contradictions.length - 1]
  const status = ended ? (ended === 'win' ? '你赢了' : '你输了') : pending ? '录入结果' : fixing ? '修正棋盘' : myTurn ? '轮到你' : '录入对方的棋'
  // while entering the opponent's move the piece is being moved, not inspected
  const showInfo = selId >= P && !pending && !fixing && !ended && (myTurn || targets.size === 0)

  const battle = pending?.stage === 'battle' ? pending.ev : null
  const myName = battle ? NAMES[obs.type[battle.side === 0 ? battle.id : battle.battle!.defId]] : ''
  const outcomes: [BattleResult, string][] = battle?.side === 0
    ? [[WIN, '吃掉对方'], [LOSE, `我的${myName}阵亡`], [BOTH, '同归于尽']]
    : [[WIN, `我的${myName}被吃`], [LOSE, '对方的子阵亡'], [BOTH, '同归于尽']]
  const mayBeFlag = battle?.side === 0 && (obs.mask[battle.battle!.defId - P] & (1 << FLAG)) !== 0

  return (
    <main className="app match advisor">
      <Bar back={onExit} tools={<>
        <span aria-label="已录步数"><Footprints />{events.filter(e => !e.edit).length}</span>
        <span className="clock" aria-label={`无吃子 ${obs.quietPlies} / ${rules.drawPlies}`}><Hourglass />{obs.quietPlies}/{rules.drawPlies}</span>
      </>}>{status}</Bar>
      <div className="boardwrap">
        <BoardView tiles={tiles} selected={selected} targets={targets} last={pending?.ev ?? last} arrows={showInfo ? [] : arrows} onTap={ended || pending ? undefined : tap} />
      </div>
      <div className="panel">
        {clash !== undefined && !ended && (
          <div className="msg clash">{describe(events[clash], obs, clash + 1)}的结果与之前的记录矛盾，推断时已忽略它。请检查规则开关，或撤销后重录。</div>
        )}

        {battle && (
          <>
            <div className="msg">{battle.side === 0 ? `我的${myName}进攻，结果是？` : `对方进攻我的${myName}，结果是？`}</div>
            <div className="btns">
              {outcomes.map(([r, label]) => (
                <button key={r} className="btn tall" onClick={() => onResult(r)}>
                  {label}{fits(battle, r) === 0 && <small>与记录矛盾</small>}
                </button>
              ))}
            </div>
            <div className="btns">
              {mayBeFlag && <button className="btn primary" onClick={() => onResult(WIN, true)}><Flag />夺旗</button>}
              <button className="btn" onClick={() => setPending(null)}>取消</button>
            </div>
          </>
        )}
        {pending?.stage === 'reveal' && (
          <>
            <div className="msg">对方亮旗了吗？</div>
            <div className="btns">
              <button className="btn tall" onClick={() => onReveal(-1)}>没有</button>
              <button className="btn tall" onClick={() => onReveal(sq(0, 1))}><Flag />左侧</button>
              <button className="btn tall" onClick={() => onReveal(sq(0, 3))}><Flag />右侧</button>
            </div>
          </>
        )}

        {!pending && !ended && fixing && (
          <>
            <div className="msg">手动修正不计入推断</div>
            <div className="btns">
              <button className="btn" disabled={selId < 0} onClick={() => commit({ side: 0, id: selId, from: selected, to: selected, edit: 'remove' })}><Trash2 />移除</button>
              <button className="btn" onClick={() => commit({ side: 0, id: 0, from: 0, to: 0, edit: 'turn' })}><ArrowLeftRight />改成{myTurn ? '对方' : '我'}走</button>
            </div>
          </>
        )}

        {!pending && !ended && !fixing && (
          <>
            {showInfo && (
              <EnemyInfo slot={selId - P} marg={marg} showProbs={inferOn} mark={marks[selId]} onClose={() => setSelected(-1)}
                onMark={(type) => { const m = { ...marks }; if (type === undefined) delete m[selId]; else m[selId] = type; setMarks(m) }} />
            )}
            {myTurn && !showInfo && (
              hintBusy || !hint ? <div className="msg" role="status" aria-label="正在计算建议"><LoaderCircle className="spin" /></div>
                : hint.length === 0 ? <div className="msg">没有可走的子。</div>
                  : <HintList lines={hint} pick={hintPick} onPick={setHintPick} />
            )}
          </>
        )}

        {!pending && (
          <div className="btns">
            <IconButton label="撤销" disabled={events.length === 0} onClick={undo}><Undo2 /></IconButton>
            {!ended && <IconButton label={fixing ? '修正完成' : '修正'} aria-pressed={fixing} onClick={() => { setFixing(!fixing); setSelected(-1) }}>
              {fixing ? <Check /> : <Pencil />}
            </IconButton>}
            {!ended && <Inference active={inferOn} toggle={() => setInferOn(!inferOn)} />}
            {!ended && myTurn && !showInfo && !fixing && hint && hint.length > 0 &&
              <button className="btn primary" onClick={() => attempt(hint[hintPick].move >> 6, hint[hintPick].move & 63)}>
                <Check />照这步走
              </button>}
            {ended && <button className="btn primary" onClick={onExit}><Home />回首页</button>}
          </div>
        )}
      </div>
    </main>
  )
}
