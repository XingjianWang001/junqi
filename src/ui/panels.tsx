import { Eraser, Eye, EyeOff, Star, X } from 'lucide-react'
import { IconButton } from './controls'
import { NAMES, NTYPES, SHORT } from '../engine/rules'
import type { HintLine } from '../engine/worker'
import type { Tile } from './BoardView'

/** How an enemy piece of unknown type is drawn: the player's mark, else the engine's guess when it leans clearly one way. */
export function enemyTile(slot: number, mark: number | undefined, marg: Float32Array | null, showGuess: boolean): Tile {
  if (mark !== undefined) return { label: SHORT[mark], kind: 'enemy' }
  if (!showGuess || !marg) return { label: '', kind: 'enemy' }
  let top = 0
  for (let x = 1; x < NTYPES; x++) if (marg[slot * NTYPES + x] > marg[slot * NTYPES + top]) top = x
  const p = marg[slot * NTYPES + top]
  if (p >= 0.95) return { label: NAMES[top], kind: 'enemy' }
  return { label: p >= 0.45 ? SHORT[top] + '?' : '', kind: 'enemy', faint: true }
}

interface InfoProps {
  slot: number
  marg: Float32Array | null
  showProbs: boolean
  mark: number | undefined
  onMark: (type: number | undefined) => void
  onClose: () => void
}

/** Probability bars and marking buttons for one enemy piece. */
export function EnemyInfo({ slot, marg, showProbs, mark, onMark, onClose }: InfoProps) {
  const probs = showProbs && marg
    ? Array.from({ length: NTYPES }, (_, x) => [x, marg[slot * NTYPES + x]] as [number, number]).filter(([, p]) => p >= 0.03).sort((a, b) => b[1] - a[1]).slice(0, 5)
    : []
  return (
    <div className="enemy-info">
      {probs.length > 0 && (
        <div className="probs">
          {probs.map(([x, p]) => [
            <span key={`n${x}`}>{NAMES[x]}</span>,
            <span key={`t${x}`} className="track"><span className="fill" style={{ display: 'block', width: `${p * 100}%` }} /></span>,
            <span key={`p${x}`} className="num">{Math.round(p * 100)}%</span>,
          ])}
        </div>
      )}
      <div className="marks" role="group" aria-label="标记暗子">
        {SHORT.map((label, x) => (
          <button key={x} aria-label={NAMES[x]} aria-pressed={mark === x} onClick={() => onMark(x)}>{label}</button>
        ))}
        <IconButton label="清除标记" onClick={() => onMark(undefined)}><Eraser /></IconButton>
        <IconButton label="关闭" onClick={onClose}><X /></IconButton>
      </div>
    </div>
  )
}

export function HintList({ lines, pick, onPick }: { lines: HintLine[]; pick: number; onPick: (i: number) => void }) {
  if (!lines.length) return null
  return (
    <div className="hints">
      <div className="options" role="group" aria-label="走法建议">
        {lines.map((h, i) => (
          <button key={h.move} aria-label={i === 0 ? '推荐' : `备选${i}`} aria-pressed={pick === i} onClick={() => onPick(i)}>
            {i === 0 ? <Star fill="currentColor" /> : i + 1}
          </button>
        ))}
      </div>
      <span aria-live="polite">{lines[pick].text}</span>
    </div>
  )
}

export function Inference({ active, toggle }: { active: boolean; toggle: () => void }) {
  return <button className="btn" aria-pressed={active} onClick={toggle}>{active ? <Eye /> : <EyeOff />}推断</button>
}
