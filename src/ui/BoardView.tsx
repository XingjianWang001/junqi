import { ADJ, IS_CAMP, IS_HQ, N, RAIL_ADJ, colOf, rowOf } from '../engine/board'

export interface Tile {
  label: string
  kind: 'own' | 'enemy'
  /** A guess rather than a known piece: drawn lighter. */
  faint?: boolean
}
export interface Arrow { from: number; to: number; main: boolean }

interface Props {
  tiles: (Tile | null)[]
  /** Show only the player's own half (rows 6-11). */
  half?: boolean
  selected?: number
  targets?: Set<number>
  last?: { from: number; to: number }
  arrows?: Arrow[]
  onTap?: (square: number) => void
}

const CW = 100, CH = 66, GAP = 36
const W = CW * 5, H = CH * 12 + GAP
const cx = (s: number) => CW / 2 + colOf(s) * CW
const cy = (s: number) => CH / 2 + rowOf(s) * CH + (rowOf(s) >= 6 ? GAP : 0)

const EDGES: { a: number; b: number; rail: boolean }[] = []
for (let a = 0; a < N; a++) for (const b of ADJ[a]) if (a < b) EDGES.push({ a, b, rail: RAIL_ADJ[a].includes(b) })

export function BoardView({ tiles, half, selected = -1, targets, last, arrows, onTap }: Props) {
  const top = half ? cy(30) - CH / 2 : 0
  const shown = (s: number) => !half || s >= 30
  return (
    <svg className="board" aria-label={half ? "布阵棋盘" : "军棋棋盘"} viewBox={`-9 ${top - 9} ${W + 18} ${H - top + 18}`} preserveAspectRatio="xMidYMid meet">
      <defs>
        <linearGradient id="paper" x2="0" y2="1">
          <stop stopColor="#c5b997"/><stop offset=".48" stopColor="#f0dfb9"/><stop offset="1" stopColor="#caba95"/>
        </linearGradient>
        <linearGradient id="own" x2=".15" y2="1">
          <stop stopColor="#fffbed"/><stop offset="1" stopColor="#f0d8a8"/>
        </linearGradient>
        <linearGradient id="enemy" x2="0" y2="1">
          <stop stopColor="#bc5037"/><stop offset="1" stopColor="#923527"/>
        </linearGradient>
        <pattern id="grid" width="20" height="20" patternUnits="userSpaceOnUse">
          <path d="M0 20V0H20" stroke="#604c31" strokeWidth="1" fill="none" opacity=".15"/>
        </pattern>
        <g id="back" fill="#eab677">
          <path d="M0 -15L4 -5L15 -4L7 3L9 14L0 8L-9 14L-7 3L-15 -4L-4 -5Z"/>
          <path d="M16 -3L30 -6L27 -1L12 1ZM13 4L25 2L22 6L12 8ZM-16 -3L-30 -6L-27 -1L-12 1ZM-13 4L-25 2L-22 6L-12 8Z"/>
        </g>
        <g id="mountains" fill="none" stroke="#655d42" strokeWidth="2.2" strokeLinejoin="round">
          <path d="M-56 11H56M-46 11L-24 -7L-12 2M-24 11L0 -14L25 11M14 1L27 -6L46 11M-9 -4L-4 -1L1 -5L6 -2L9 -4"/>
        </g>
        <marker id="headMain" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="4" markerHeight="4" orient="auto">
          <path d="M0,0 L10,5 L0,10 z" fill="#008875" />
        </marker>
        <marker id="headAlt" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="4" markerHeight="4" orient="auto">
          <path d="M0,0 L10,5 L0,10 z" fill="#7a8794" />
        </marker>
      </defs>
      <rect x="-8" y={top - 8} width={W + 16} height={H - top + 16} rx="14" fill="url(#paper)" stroke="#ffe4a6" strokeWidth="2"/>
      <rect x="-4" y={top - 4} width={W + 8} height={H - top + 8} rx="11" fill="url(#grid)" stroke="#786a4b" strokeWidth="2"/>
      {!half && <g opacity=".85"><use href="#mountains" x="150" y={H/2}/><use href="#mountains" x="350" y={H/2}/></g>}
      {EDGES.filter((e) => !e.rail && shown(e.a) && shown(e.b)).map((e) => (
        <line key={`r${e.a}-${e.b}`} x1={cx(e.a)} y1={cy(e.a)} x2={cx(e.b)} y2={cy(e.b)} stroke="#86795b" strokeWidth="3" />
      ))}
      {EDGES.filter((e) => e.rail && shown(e.a) && shown(e.b)).map((e) => (
        <g key={`t${e.a}-${e.b}`}>
          <line x1={cx(e.a)} y1={cy(e.a)} x2={cx(e.b)} y2={cy(e.b)} stroke="#444735" strokeWidth="9" />
          <line x1={cx(e.a)} y1={cy(e.a)} x2={cx(e.b)} y2={cy(e.b)} stroke="#f2ddaa" strokeWidth="5" strokeDasharray="7 6" />
        </g>
      ))}
      {Array.from({ length: N }, (_, s) => s).filter(shown).map((s) => {
        const x = cx(s), y = cy(s)
        return <g key={s} transform={`translate(${x},${y})`} stroke="#6e674a" fill="#e6d5aa" strokeWidth="2.5">
          {IS_CAMP[s] ? <>
            <circle r="26" /><circle r="21" strokeWidth="1"/>
            <path d="M-14 9L2 -13M14 9L-2 -13M-10 8H10L0 -6Z" fill="#847858" strokeLinejoin="round" />
            <path d="M-4 10H4L0 0Z" stroke="none" />
          </> : <>
            <rect x="-39" y="-21" width="78" height="42" rx="5" fill="#d7c69f" strokeWidth={IS_HQ[s] ? 4 : 1.4}/>
            {IS_HQ[s] && <path d="M-8 13V-13Q0 -17 10 -11V1Q2 -4 -8 0" fill="#736144" />}
          </>}
        </g>
      })}
      {last && shown(last.from) && <rect x={cx(last.from) - 44} y={cy(last.from) - 26} width="88" height="52" rx="10" fill="none" stroke="#b5680e" strokeWidth="4" strokeDasharray="6 5" />}
      {tiles.map((t, s) => {
        if (!t || !shown(s)) return null
        const own = t.kind === 'own'
        return (
          <g key={`p${s}`} transform={`translate(${cx(s)},${cy(s)})`}>
            <rect x="-43" y="-23" width="86" height="50" rx="8" fill={own ? '#967042' : '#642b22'} stroke="#493d2e" strokeWidth="1.5"/>
            <rect x="-43" y="-26" width="86" height="49" rx="8" fill={`url(#${t.kind})`} stroke={own ? '#6a5437' : '#652a21'} strokeWidth="1.5"/>
            <rect x="-39" y="-22" width="78" height="41" rx="5" fill="none" stroke={own ? '#b59862' : '#edac70'} strokeWidth="1.3"/>
            {t.label
              ? <text x="0" y="8" textAnchor="middle" fontSize="28" fill={own ? '#153632' : '#fff4cb'} opacity={t.faint ? 0.8 : 1}>{t.label}</text>
              : <use href="#back" y="-2" />}
          </g>
        )
      })}
      {last && shown(last.to) && <rect x={cx(last.to) - 46} y={cy(last.to) - 29} width="92" height="58" rx="10" fill="none" stroke="#ffad19" strokeWidth="5" />}
      {selected >= 0 && <rect x={cx(selected) - 46} y={cy(selected) - 28} width="92" height="56" rx="12" fill="none" stroke="#007061" strokeWidth="6" />}
      {targets && [...targets].filter(shown).map((s) =>
        tiles[s]
          ? <rect key={`g${s}`} x={cx(s) - 46} y={cy(s) - 28} width="92" height="56" rx="12" fill="none" stroke="#008875" strokeWidth="5" />
          : <circle key={`g${s}`} cx={cx(s)} cy={cy(s)} r="12" fill="#008875" stroke="#fff8da" strokeWidth="3" />,
      )}
      {arrows?.map((a, i) => {
        const dx = cx(a.to) - cx(a.from), dy = cy(a.to) - cy(a.from)
        const len = Math.hypot(dx, dy) || 1
        const k = (len - 20) / len
        return (
          <line key={`a${i}`} x1={cx(a.from) + dx * 12 / len} y1={cy(a.from) + dy * 12 / len} x2={cx(a.from) + dx * k} y2={cy(a.from) + dy * k}
            stroke={a.main ? '#008875' : '#7a8794'} strokeWidth={a.main ? 9 : 6} strokeLinecap="round" markerEnd={a.main ? 'url(#headMain)' : 'url(#headAlt)'} opacity="0.92" />
        )
      })}
      {onTap && Array.from({ length: N }, (_, s) => s).filter(shown).map((s) => (
        <rect key={`h${s}`} x={cx(s) - CW / 2} y={cy(s) - CH / 2} width={CW} height={CH} fill="transparent" role="button" tabIndex={0}
          aria-label={`${rowOf(s) + 1}行${colOf(s) + 1}列 ${tiles[s]?.kind === 'enemy' ? '对方' : ''}${tiles[s]?.label || (tiles[s] ? '暗子' : IS_CAMP[s] ? '行营' : IS_HQ[s] ? '大本营' : '空位')}`}
          onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onTap(s) } }} onClick={() => onTap(s)} />
      ))}
    </svg>
  )
}
