import type { Request, Response } from '../engine/worker'

type Pending = (r: Response) => void
type Body = Request extends infer R ? (R extends { id: number } ? Omit<R, 'id'> : never) : never

/** Talks to the engine worker. A newer request of the same kind replaces an older one. */
class EngineClient {
  private worker = this.spawn()
  private next = 1
  private waiting = new Map<number, Pending>()

  private spawn(): Worker {
    const w = new Worker(new URL('../engine/worker.ts', import.meta.url), { type: 'module' })
    w.onmessage = (e: MessageEvent<Response>) => {
      const done = this.waiting.get(e.data.id)
      this.waiting.delete(e.data.id)
      done?.(e.data)
    }
    return w
  }

  ask<K extends Response['kind']>(body: Body & { kind: K }): Promise<Extract<Response, { kind: K }>> {
    const id = this.next++
    return new Promise((resolve) => {
      this.waiting.set(id, resolve as Pending)
      this.worker.postMessage({ ...body, id })
    })
  }

  /** Drops everything in progress (the worker may be mid-search). */
  reset() {
    this.worker.terminate()
    this.waiting.clear()
    this.worker = this.spawn()
  }
}

/** Plays the computer opponent's moves. */
export const opponent = new EngineClient()
/** Works for the player: hints and the inference view. Separate so it never waits behind the opponent's thinking. */
export const adviser = new EngineClient()
