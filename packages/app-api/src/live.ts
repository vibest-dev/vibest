import type { EventStream } from "@vibest/schema/event-stream"
import type { WatchedState } from "@vibest/state/vibest-model"
import {
  applyEvent,
  emptyState,
  ListOrder,
  type ListRead,
  listsRead,
  RECONNECTING,
  withInventory,
} from "@vibest/state/watch-state"

import type { Api, Heard } from "./api.ts"
import { type Failure, type Problem, tooOldOf } from "./connection-problem.ts"
import { listeners } from "./listeners.ts"

export const CONNECTING = "Connecting…"

export const EXPIRED = "Session expired: open again from herdr-app or `vibest web`"

export const RETRY_MS = 3000

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const nothing = () => undefined

const failureOf = async (stream: Promise<void>): Promise<Failure> => {
  try {
    await stream

    return new Error("the stream ended")
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error))
  }
}

interface Hearing {
  readonly api: Api
  readonly retryMs: number
  readonly abort: AbortController
}

export const hearOf =
  (live: Hearing) =>
  (session: Heard, hearer: (item: EventStream.Item) => void): (() => void) => {
    const heard = new AbortController()

    const listen = async () => {
      while (!heard.signal.aborted && !live.abort.signal.aborted) {
        await live.api.follow(hearer, heard.signal, session).catch((error: Error) => {
          if (tooOldOf(error) !== null) heard.abort()
        })

        await wait(live.retryMs)
      }
    }

    void listen()

    return () => heard.abort()
  }

export class LiveStore {
  state: WatchedState = emptyState(CONNECTING)
  readonly changes = listeners()
  readonly events = listeners<[EventStream.Item]>()
  readonly subscribe = this.changes.on
  readonly hear = hearOf(this)
  readonly abort = new AbortController()
  readonly listReads = new Map<string, number>()
  order = new ListOrder()
  pending: EventStream.Item[] | null = null
  initialized = false
  problem: Problem | null = null
  paused = false
  again = false
  attempt = new AbortController()
  wake: () => void = nothing
  delay: number

  constructor(
    readonly api: Api,
    readonly retryMs = RETRY_MS,
    readonly expiredNote = EXPIRED,
    readonly explain: (failure: Failure) => Problem | null = () => null,
    readonly slowestMs = retryMs,
  ) {
    this.delay = retryMs
  }

  getSnapshot = (): WatchedState => this.state

  set(state: WatchedState): void {
    if (state === this.state) return

    this.state = state
    this.changes.tell()
  }

  signedOut(): void {
    this.problem = this.explain({ status: 401 })
    this.stop()
    this.set({ ...this.state, note: this.expiredNote })
  }

  stop(): void {
    this.abort.abort()
    this.attempt.abort()
    this.wake()
  }

  pause(): void {
    this.paused = true
    this.attempt.abort()
  }

  resume(): void {
    this.paused = false
    this.delay = this.retryMs
    this.wake()
  }

  retry(): void {
    if (this.paused || this.state.note === "") return

    this.again = true
    this.attempt.abort()
    this.resume()
  }

  async refresh(): Promise<void> {
    if (!this.initialized) return

    const { order, state } = this
    const local = state.localEnvironmentId === null ? [] : [state.localEnvironmentId]

    const peers = state.environments.flatMap(({ environmentId, status }) =>
      status === "connected" ? [environmentId] : [],
    )

    await Promise.all([...new Set([...local, ...peers])].map((each) => this.read(order, order.begin(each))))
  }

  rest(ms?: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = ms === undefined ? undefined : setTimeout(resolve, ms)

      this.wake = () => {
        clearTimeout(timer)
        resolve()
      }
    })
  }

  async start(): Promise<void> {
    while (!this.abort.signal.aborted) {
      if (this.paused) {
        await this.rest()
        continue
      }

      const attempt = new AbortController()

      this.again = false
      this.attempt = attempt
      this.order = new ListOrder()
      this.pending = null
      this.initialized = false

      const failure = await failureOf(
        this.api.follow((item) => attempt.signal.aborted || this.arrive(item), attempt.signal),
      )

      if (this.abort.signal.aborted) return

      if (this.paused || this.again) continue

      this.problem = this.pending === null && !this.initialized ? this.explain(failure) : null
      this.set({ ...this.state, note: RECONNECTING })

      const delay = this.initialized ? this.retryMs : this.delay

      this.delay = Math.min(delay * 2, this.slowestMs)
      await this.rest(delay)
    }
  }

  arrive(item: EventStream.Item): void {
    if (this.pending !== null) {
      this.pending.push(item)

      return
    }

    if (!this.initialized) {
      const { attempt } = this

      this.pending = [item]
      void this.api.inventory().then(
        (inventory) => {
          if (attempt.signal.aborted) return

          this.problem = null
          this.set(withInventory(this.state, inventory))
          this.initialized = true
          const held = this.pending ?? []

          this.pending = null

          for (const each of held) this.arrive(each)
        },
        () => attempt.abort(),
      )

      return
    }

    const { apply, read } = this.order.arrive(item)
    const now = Date.now()

    this.set(apply.reduce((next, event) => applyEvent(next, event, now), this.state))

    if (read !== null) void this.read(this.order, read)

    this.events.tell(item)
  }

  async read(order: ListOrder, read: ListRead): Promise<void> {
    const id = read.environmentId
    const local = id === this.state.localEnvironmentId
    const peer = this.state.environments.find((e) => e.environmentId === id)

    const lists = await Promise.all([
      this.api.lists(id, local),
      !local && (!peer?.here || peer.status !== "connected") ? this.api.inventory() : undefined,
    ]).then(
      ([rows, inventory]) => {
        const found = inventory?.data.find((e) => e.environmentId === id)

        return found === undefined ? rows : { ...rows, peer: found }
      },
      (): null => null,
    )

    if (order !== this.order || !order.current(read) || this.abort.signal.aborted) return

    if (lists === null) {
      await wait(this.retryMs)

      return this.attempt.signal.aborted ? undefined : this.read(order, read)
    }

    const held = order.settle(read)

    if (held !== null) {
      this.listReads.set(id, (this.listReads.get(id) ?? 0) + 1)
      this.set(listsRead(this.state, read, lists, held, Date.now()))
    }
  }
}
