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

import type { Api } from "./api.ts"

export const CONNECTING = "Connecting…"

export const EXPIRED = "Session expired: open again from herdr-app or `vibest web`"

export const TOKEN_REFUSED = "The token was refused. Connect again."

export const RETRY_MS = 3000

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export class LiveStore {
  state: WatchedState = emptyState(CONNECTING)
  readonly listeners = new Set<() => void>()
  readonly abort = new AbortController()
  order = new ListOrder()
  pending: EventStream.Item[] | null = null
  initialized = false
  expired = false

  constructor(
    readonly api: Api,
    readonly onEvent: (item: EventStream.Item) => void,
    readonly retryMs = RETRY_MS,
    readonly expiredNote = EXPIRED,
  ) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)

    return () => this.listeners.delete(listener)
  }

  getSnapshot = (): WatchedState => this.state

  hear = (
    session: { readonly sessionId: string; readonly environmentId: string },
    hearer: (item: EventStream.Item) => void,
  ): (() => void) => {
    const abort = new AbortController()

    const listen = async () => {
      while (!abort.signal.aborted && !this.expired) {
        await this.api.follow(hearer, abort.signal, session).catch(() => undefined)
        await wait(this.retryMs)
      }
    }

    void listen()

    return () => abort.abort()
  }

  set(state: WatchedState): void {
    if (state === this.state) return

    this.state = state

    for (const listener of this.listeners) listener()
  }

  signedOut(): void {
    this.expired = true
    this.abort.abort()
    this.set({ ...this.state, note: this.expiredNote })
  }

  stop(): void {
    this.abort.abort()
  }

  async start(): Promise<void> {
    while (!this.abort.signal.aborted) {
      this.order = new ListOrder()
      this.pending = null
      this.initialized = false

      await this.api.follow((item) => this.arrive(item), this.abort.signal).catch(() => undefined)

      if (this.abort.signal.aborted) return

      this.set({ ...this.state, note: RECONNECTING })
      await wait(this.retryMs)
    }
  }

  arrive(item: EventStream.Item): void {
    if (this.pending !== null) {
      this.pending.push(item)

      return
    }

    if (!this.initialized) {
      this.pending = [item]
      void this.api.inventory().then(
        (inventory) => {
          this.set(withInventory(this.state, inventory))
          this.initialized = true
          const held = this.pending ?? []

          this.pending = null

          for (const each of held) this.arrive(each)
        },
        () => this.abort.signal.aborted || this.set({ ...this.state, note: RECONNECTING }),
      )

      return
    }

    const { apply, read } = this.order.arrive(item)
    const now = Date.now()

    this.set(apply.reduce((next, event) => applyEvent(next, event, now), this.state))

    if (read !== null) void this.read(this.order, read)

    this.onEvent(item)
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

      return this.read(order, read)
    }

    const held = order.settle(read)

    if (held !== null) this.set(listsRead(this.state, read, lists, held, Date.now()))
  }
}
