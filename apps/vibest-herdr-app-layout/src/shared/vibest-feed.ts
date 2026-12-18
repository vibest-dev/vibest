import type { Socket } from "net"

import { AUTHORIZATION_HEADER, bearer, PROTOCOL_HEADER } from "@vibest/schema/headers"
import { PROTOCOL } from "@vibest/schema/version"
import type { AsyncContext } from "gpui-kit"

import { SseResponse } from "./sse.ts"
import { target, type Success } from "./vibest-api.ts"
import { NOT_CONNECTED, refusalNote, type WatchedState } from "./vibest-model.ts"
import { VIEW } from "./view-state-slots.ts"
import {
  applyEvent,
  firstDelivery,
  harnessListsOf,
  issuesOf,
  ListOrder,
  type ListRead,
  type Lists,
  listsRead,
  NOTHING_PUBLISHED,
  published,
  RECONNECTING,
  unplaced,
  repliesOf,
  viewOf,
  withInventory,
} from "./watch-state.ts"

const RETRY_MS = 3000

const REREADS = 10

export const STATE = "vibest.environment.state"

export const HARNESSES = "vibest.environment.harnesses"

export const ISSUES = "vibest.environment.issues"

export const REPLIES = "vibest.environment.replies"

export const CONNECTING = "Connecting…"

export interface Server {
  readonly url: string
  readonly port: number
  readonly token: string
}

export interface FeedHost {
  readonly server: () => Promise<Server | null>
  readonly connect: (port: number) => Promise<Socket>
  readonly read: (key: string) => string
  readonly write: (key: string, value: string) => void
  readonly inventory: () => Promise<Success<"environment.list">>
  readonly lists: (environmentId: string, local: boolean) => Promise<Lists>
}

export const auth = (d: Server) => ({
  [AUTHORIZATION_HEADER]: bearer(d.token),
  [PROTOCOL_HEADER]: String(PROTOCOL),
})

const sharedWatched = (host: FeedHost): WatchedState => ({
  ...viewOf(host.read(STATE), CONNECTING),
  harnesses: harnessListsOf(host.read(HARNESSES)),
  issues: issuesOf(host.read(ISSUES)),
  replies: repliesOf(host.read(REPLIES)),
  note: CONNECTING,
})

export class VibestFeed {
  state: WatchedState
  written = NOTHING_PUBLISHED
  run = 0
  order: ListOrder | null = null

  constructor(
    readonly host: FeedHost,
    readonly delivered: () => void,
  ) {
    this.state = sharedWatched(host)
  }

  start(cx: AsyncContext): void {
    this.run += 1
    this.state = sharedWatched(this.host)
    this.written = NOTHING_PUBLISHED
    this.set(cx, this.state, this.run)
    this.follow(cx, this.run)
  }

  stop(): void {
    this.run += 1
  }

  follow(cx: AsyncContext, run: number): void {
    if (run !== this.run) return

    cx.spawn(async (task) => {
      await this.watch(task, run).catch(() => this.set(task, { ...this.state, note: NOT_CONNECTED }, run))
      task.timer.after(RETRY_MS, (again) => this.follow(again, run))
    })
  }

  set(cx: AsyncContext, state: WatchedState, run: number): void {
    if (run !== this.run) return

    const next = published(state)
    const first = firstDelivery(this.state, state)

    if (next.view !== this.written.view) this.host.write(STATE, next.view)

    if (next.harnesses !== this.written.harnesses) this.host.write(HARNESSES, next.harnesses)

    if (next.kinds !== this.written.kinds) this.host.write(VIEW.machineKinds.key, next.kinds)

    if (next.issues !== this.written.issues) this.host.write(ISSUES, next.issues)

    if (next.replies !== this.written.replies) this.host.write(REPLIES, next.replies)

    this.state = state
    this.written = next

    if (first) this.delivered()

    cx.notify()
  }

  read(cx: AsyncContext, run: number, order: ListOrder, read: ListRead, rereads = REREADS): void {
    if (run !== this.run || order !== this.order || !order.current(read)) return

    cx.spawn(async (task) => {
      const id = read.environmentId
      const local = id === this.state.localEnvironmentId
      const peer = this.state.environments.find((e) => e.environmentId === id)

      const lists = await Promise.all([
        this.host.lists(id, local),
        !local && (!peer?.here || peer.status !== "connected") ? this.host.inventory() : undefined,
      ]).then(
        ([rows, inventory]) => ({ ...rows, peer: inventory?.data.find((e) => e.environmentId === id) }),
        (): null => null,
      )

      if (run !== this.run || order !== this.order || !order.current(read)) return

      if (lists === null) {
        task.timer.after(RETRY_MS, (again) => this.read(again, run, order, read, rereads))

        return
      }

      const held = order.settle(read)

      if (held === null) return

      this.set(task, listsRead(this.state, read, lists, held, Date.now()), run)

      if (rereads > 0 && unplaced(this.state, id))
        task.timer.after(RETRY_MS, (again) => {
          if (run === this.run && order === this.order && !order.held.has(id))
            this.read(again, run, order, order.reread(id), rereads - 1)
        })
    })
  }

  async watch(cx: AsyncContext, run: number): Promise<void> {
    const d = await this.host.server()

    if (!d) return this.set(cx, { ...this.state, note: NOT_CONNECTED }, run)

    const socket = await this.host.connect(d.port)
    const sse = new SseResponse()
    const headers = Object.entries(auth(d)).map(([k, v]) => `${k}: ${v}\r\n`)

    await socket.write(
      `GET ${target("event.subscribe")} HTTP/1.0\r\naccept: text/event-stream\r\n${headers.join("")}\r\n`,
    )

    const order = new ListOrder()

    this.order = order
    let initialized = false

    try {
      for (;;) {
        const bytes = await socket.read()

        if (run !== this.run) return

        if (bytes === null) {
          const note = sse.status === 200 ? RECONNECTING : refusalNote(sse.refusalTag())

          return this.set(cx, { ...this.state, note }, run)
        }

        const frames = sse.push(bytes)

        if (!initialized && sse.status === 200) {
          const inventory = await this.host.inventory()

          if (run !== this.run) return
          this.set(cx, withInventory(this.state, inventory), run)
          initialized = true
        }

        const now = Date.now()
        let state = this.state

        for (const frame of frames) {
          if (frame.error) return this.set(cx, { ...state, note: RECONNECTING }, run)

          for (const item of frame.result ?? []) {
            const { apply, read } = order.arrive(item)

            state = apply.reduce((next, event) => applyEvent(next, event, now), state)

            if (read !== null) this.read(cx, run, order, read)
          }
        }

        if (state !== this.state) this.set(cx, state, run)
      }
    } finally {
      if (this.order === order) this.order = null
      socket.close()
    }
  }
}
