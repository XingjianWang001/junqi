import { useRef } from 'react'
import { ArrowRight, BookOpen, Bot, ChevronRight, ChevronsUp, Clock3, Flag, History, Shuffle, UserRound, X } from 'lucide-react'
import type { Rules } from '../engine/rules'
import { First, LEVEL_NAMES, Level, Settings } from './settings'
import { IconButton, Seg } from './controls'

interface Props {
  settings: Settings
  onChange: (s: Settings) => void
  mode: 'play' | 'advisor'
  setMode: (mode: 'play' | 'advisor') => void
  onStart: () => void
  onResumePlay?: () => void
  onResumeAdvice?: () => void
}

const RULE_ROWS = [
  ['revealFlagOnCommanderDeath', '司令阵亡亮军旗'],
  ['bombDestroysMine', '炸弹可炸地雷'],
  ['mineExplodes', '撞雷同归于尽'],
  ['flagNeedsMinesCleared', '排尽地雷才能夺旗'],
] as const

function RulesMenu({ rules, change }: { rules: Rules; change: (patch: Partial<Rules>) => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  return <>
    <button className="rules-link" onClick={() => ref.current?.showModal()}><BookOpen />对局规则<ChevronRight /></button>
    <dialog ref={ref} aria-label="对局规则" onClick={e => { if (e.target === ref.current) ref.current.close() }}>
      <div className="rulebook">
        <div className="row"><h2><BookOpen />对局规则</h2><IconButton label="关闭" onClick={() => ref.current?.close()}><X /></IconButton></div>
        {RULE_ROWS.map(([key, label]) => (
          <button key={key} className="row rule" role="switch" aria-checked={rules[key]} onClick={() => change({ [key]: !rules[key] })}>
            {label}<span className="switch" />
          </button>
        ))}
        <div className="stack">
          <span className="triangle">三角雷
            <svg viewBox="0 0 60 38" width="52" aria-label="大本营前方、左右各一雷" role="img">
              <g stroke="currentColor" fill="none" strokeWidth="2">
                <path d="M10 28H50M30 28V9" />
                <rect x="22" y="21" width="16" height="14" rx="2" fill="#19362d" />
              </g>
              <g fill="currentColor">
                <circle cx="10" cy="28" r="7" /><circle cx="50" cy="28" r="7" /><circle cx="30" cy="9" r="7" />
              </g>
            </svg>
          </span>
          <Seg label="三角雷" value={rules.triangleMines} options={[['off', '关'], ['flag', '军旗旁'], ['any', '任一大本营']]} onPick={triangleMines => change({ triangleMines })} />
        </div>
        <div className="stack">
          <span>连续无吃子判和</span>
          <Seg label="连续无吃子判和" value={String(rules.drawPlies)} options={[['60', '60 步'], ['70', '70 步'], ['80', '80 步']]} onPick={v => change({ drawPlies: Number(v) })} />
        </div>
      </div>
    </dialog>
  </>
}

export function Home({ settings, onChange, mode, setMode, onStart, onResumePlay, onResumeAdvice }: Props) {
  const advisor = mode === 'advisor'
  const resume = advisor ? onResumeAdvice : onResumePlay
  return (
    <main className="home">
      <div className="landscape" aria-hidden="true" />
      <h1 className="wordmark">军棋参谋<span aria-hidden="true">★</span></h1>
      <div className="console">
        <div className="modes" role="group" aria-label="模式">
          <button aria-pressed={!advisor} onClick={() => setMode('play')}><img src="./battle.svg" alt="" />人机对战</button>
          <button aria-pressed={advisor} onClick={() => setMode('advisor')}><img src="./scout.svg" alt="" />参谋模式</button>
        </div>
        <div className="choices">
          {advisor ?
            <div className="row"><span><Clock3 />思考</span>
              <Seg label="思考时间" value={String(settings.thinkMs)} options={[['1000', '1 秒'], ['2000', '2 秒'], ['3000', '3 秒'], ['5000', '5 秒']]} onPick={v => onChange({ ...settings, thinkMs: Number(v) })} />
            </div> :
            <div className="row"><span><ChevronsUp />难度</span>
              <Seg<Level> label="难度" value={settings.level} options={Object.entries(LEVEL_NAMES) as [Level, string][]} onPick={level => onChange({ ...settings, level })} />
            </div>}
          <div className="row"><span><Flag />先手</span>
            {advisor
              ? <Seg label="先手" value={settings.advFirst} options={[['me', '我先'], ['opp', '对方先']]} onPick={advFirst => onChange({ ...settings, advFirst })} />
              : <Seg<First> label="先手" value={settings.first} options={[['me', <><UserRound />我先</>], ['ai', <><Bot />电脑先</>], ['random', <><Shuffle />随机</>]]} onPick={first => onChange({ ...settings, first })} />}
          </div>
        </div>
        <div className="btns launch">
          {resume && <button className="btn" onClick={resume}><History />继续上一局</button>}
          <button className="btn primary" onClick={onStart}>开始布阵<ArrowRight /></button>
        </div>
        <RulesMenu rules={settings.rules} change={patch => onChange({ ...settings, rules: { ...settings.rules, ...patch } })} />
      </div>
    </main>
  )
}
