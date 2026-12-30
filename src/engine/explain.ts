import { ADJ, DIST, IS_CAMP, LOCAL_HQ, N, SLOT_OF, halfOf, localToGlobal } from './board'
import type { Scored } from './ai'
import type { Observation } from './belief'
import { BOMB, ENG, FLAG, MINE, NAMES, NTYPES, resolve } from './rules'
import { VAL } from './search'

const pct = (p: number) => `${Math.round(p * 100)}%`

/** Where the enemy flag is, or most probably is. */
export function likelyFlag(obs: Observation, marg: ArrayLike<number>): number {
  if (obs.enemyFlag >= 0) return obs.enemyFlag
  const enemy = 1 - obs.side
  let best = -1, bestP = -1
  for (const l of LOCAL_HQ) {
    const p = marg[SLOT_OF[l] * NTYPES + FLAG]
    if (p > bestP) {
      bestP = p
      best = localToGlobal(enemy, l)
    }
  }
  return best
}

/**
 * Chance that an attack wins, loses, or removes both, from the full estimate
 * of what the target is (the handful of positions the search looked at is too
 * coarse to quote as a percentage). Undefined when the move is not an attack.
 */
export function battleOdds(obs: Observation, marg: ArrayLike<number>, move: number): [number, number, number] | undefined {
  const target = obs.cells[move & 63] - 1
  if (target < 0) return undefined
  const mine = obs.type[obs.cells[move >> 6] - 1]
  const slot = target - obs.enemyBase
  const odds: [number, number, number] = [0, 0, 0]
  for (let x = 0; x < NTYPES; x++) odds[resolve(mine, x, obs.rules, true)] += marg[slot * NTYPES + x]
  return odds
}

function enemyBeside(obs: Observation, square: number): boolean {
  if (IS_CAMP[square]) return false
  for (const a of ADJ[square]) {
    const id = obs.cells[a] - 1
    if (id >= 0 && obs.isEnemy(id) && obs.moved[id]) return true
  }
  return false
}

/** One line saying why a move is suggested, built from what the evaluation looks at. */
export function explain(obs: Observation, marg: ArrayLike<number>, s: Scored): string {
  const from = s.move >> 6, to = s.move & 63
  const t = obs.type[obs.cells[from] - 1]
  const name = NAMES[t]
  const target = obs.cells[to] - 1
  if (target >= 0) {
    const slot = target - obs.enemyBase
    const p = (type: number) => marg[slot * NTYPES + type]
    if (p(FLAG) > 0.9) return `${name}夺取军旗`
    let top = 0
    for (let x = 1; x < NTYPES; x++) if (p(x) > p(top)) top = x
    if (t === ENG && p(MINE) >= 0.4) return `工兵挖雷，这个子有 ${pct(p(MINE))} 的可能是地雷`
    if (t === BOMB) return `炸弹换子，对方这个子最可能是${NAMES[top]}（${pct(p(top))}）`
    const o = s.odds ?? [0, 0, 0]
    const odds = `${pct(o[0])} 吃掉，${pct(o[2])} 同归于尽，${pct(o[1])} 阵亡`
    if (o[0] > 0.85) return `${name}吃子，把握很大（${odds}）`
    if (VAL[t] <= 70 && p(top) < 0.6) return `用${name}试探这个子的大小（${odds}）`
    return `${name}进攻（${odds}）`
  }
  const me = obs.cells[from] - 1
  const near = obs.proven(me) ? obs.stalking(me) : []
  if (near.length > 0) {
    const cells = obs.cells.slice()
    cells[to] = cells[from]
    cells[from] = 0
    if (obs.stalking(me, cells).length === 0) {
      const p = Math.max(...near.map((slot) => marg[slot * NTYPES + BOMB]))
      return `${name}避开疑似炸弹（${pct(p)}）`
    }
  }
  if (IS_CAMP[to]) return `${name}进行营，对方吃不到`
  const before = enemyBeside(obs, from), after = enemyBeside(obs, to)
  if (before && !after) return `${name}避开对方贴上来的子`
  const flag = likelyFlag(obs, marg)
  if (after && !before) return `${name}逼近对方的子，下一步可以进攻`
  if (flag >= 0 && halfOf(to) !== obs.side && DIST[to * N + flag] < DIST[from * N + flag]) return `${name}向对方军旗方向推进`
  if (halfOf(to) !== obs.side && halfOf(from) === obs.side) return `${name}过前线，抢占对方半场`
  if (halfOf(to) === obs.side && halfOf(from) !== obs.side) return `${name}撤回己方半场`
  return `${name}调整位置`
}
