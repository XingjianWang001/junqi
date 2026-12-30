import { useMemo, useRef, useState } from 'react'
import { ArrowRight, ArrowRightLeft, Bookmark, BookmarkPlus, Check, CircleAlert, RefreshCw, Scale, Shield, Swords, TriangleAlert, X } from 'lucide-react'
import { Bar, IconButton, Seg } from './controls'
import { SLOT_OF, globalToLocal, slotSquare } from '../engine/board'
import { STYLES, STYLE_NAMES, Style, generateLayout, review } from '../engine/layout'
import { makeRng } from '../engine/rng'
import { Layout, NAMES, Rules, layoutErrors } from '../engine/rules'
import { BoardView, Tile } from './BoardView'
import { loadFavorites, saveFavorites } from './storage'

const rng = makeRng((Date.now() ^ 0x51ed270b) >>> 0)

interface Props {
  rules: Rules
  /** Label of the button that leaves this screen. */
  startLabel: string
  initial?: Layout
  onBack: () => void
  onStart: (layout: Layout) => void
}

export function Setup({ rules, startLabel, initial, onBack, onStart }: Props) {
  const [favorites, setFavorites] = useState(loadFavorites)
  const keep = (list: typeof favorites) => { setFavorites(list); saveFavorites(list) }
  const dialog = useRef<HTMLDialogElement>(null)
  const triangle = rules.triangleMines !== 'off'
  const [style, setStyle] = useState<Style>('balanced')
  const [layout, setLayout] = useState<Layout>(() => (initial && layoutErrors(initial, rules).length === 0 ? initial : generateLayout(rng, 'balanced', { triangle })))
  const [picked, setPicked] = useState(-1)

  const tiles = useMemo(() => {
    const t: (Tile | null)[] = new Array(60).fill(null)
    layout.forEach((type, slot) => (t[slotSquare(0, slot)] = { label: NAMES[type], kind: 'own' }))
    return t
  }, [layout])
  const notes = useMemo(() => {
    const report = review(layout, rules)
    return report.filter((note, i) => report.findIndex(n => n.text === note.text) === i)
  }, [layout, rules])
  const legal = layoutErrors(layout, rules).length === 0

  const tap = (square: number) => {
    const slot = SLOT_OF[globalToLocal(0, square)]
    if (slot < 0) return
    if (picked < 0) return setPicked(square)
    if (picked !== square) {
      const other = SLOT_OF[globalToLocal(0, picked)]
      const next = layout.slice()
      ;[next[slot], next[other]] = [next[other], next[slot]]
      setLayout(next)
    }
    setPicked(-1)
  }

  const generate = (next: Style) => {
    setStyle(next)
    setLayout(generateLayout(rng, next, { triangle }))
    setPicked(-1)
  }
  const icons = { attack: <Swords />, balanced: <Scale />, defence: <Shield /> }

  return (
    <main className="app setup">
      <Bar back={onBack} tools={
        <IconButton label="收藏这个阵" disabled={!legal} onClick={() => dialog.current?.showModal()}><BookmarkPlus /></IconButton>
      }>布阵 {picked >= 0 && <ArrowRightLeft aria-label="选择另一枚棋子交换" />}</Bar>
      <div className="boardwrap">
        <BoardView tiles={tiles} half selected={picked} onTap={tap} />
      </div>
      <div className="panel">
        <div className="btns styles">
          <Seg<Style> label="阵型" value={style} options={STYLES.map(s => [s, <>{icons[s]}{STYLE_NAMES[s]}</>])}
            onPick={s => { if (s !== style) generate(s) }} />
          <IconButton label="换一个阵" onClick={() => generate(style)}><RefreshCw /></IconButton>
        </div>
        <div className="analysis">
          {favorites.length > 0 && <div className="chips">
            {favorites.map((f, i) => (
              <span className="chip" key={i}>
                <button onClick={() => { setLayout(f.layout.slice()); setPicked(-1) }}><Bookmark />{f.name}</button>
                <IconButton label={`删除${f.name}`} onClick={() => keep(favorites.filter((_, j) => j !== i))}><X /></IconButton>
              </span>
            ))}
          </div>}
          <ul className="notes">
            {notes.length === 0 && <li className="good"><Check />未发现明显弱点</li>}
            {notes.map((n, i) => <li key={i} className={n.level}>
              {n.level === 'good' ? <Check /> : n.level === 'warn' ? <TriangleAlert /> : <CircleAlert />}
              <span>{n.text}{n.lore && <small>经验判断</small>}</span>
            </li>)}
          </ul>
        </div>
        <button className="btn primary" disabled={!legal} onClick={() => onStart(layout)}>
          {legal ? <>{startLabel}<ArrowRight /></> : '请调整违规布阵'}
        </button>
      </div>
      <dialog ref={dialog} aria-label="收藏阵型">
        <form className="btns" onSubmit={e => {
          e.preventDefault()
          const name = String(new FormData(e.currentTarget).get('name')).trim()
          if (!name) return
          keep([...favorites, { name, layout: layout.slice() }])
          dialog.current?.close()
        }}>
          <IconButton type="button" label="取消" onClick={() => dialog.current?.close()}><X /></IconButton>
          <input key={favorites.length} aria-label="阵型名称" name="name" defaultValue={`我的阵 ${favorites.length + 1}`} maxLength={12} required />
          <IconButton type="submit" label="保存" className="primary"><Check /></IconButton>
        </form>
      </dialog>
    </main>
  )
}
