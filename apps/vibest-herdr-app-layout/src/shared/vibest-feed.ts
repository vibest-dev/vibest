import type { Socket } from "net"

import { AUTHORIZATION_HEADER, bearer, PROTOCOL_HEADER } from "@vibest/schema/headers"
import { PROTOCOL } from "@vibest/schema/version"
import { NOT_CONNECTED, refusalNote, type WatchedState } from "@vibest/state/vibest-model"
import {
  applyEvent,
  firstDelivery,
  harnessListsOf,
  issuesOf,
  ListOrder,
  type ListRead,
  type Lists,
  listsRead,
  type Published,
  published,
  RECONNECTING,
  repliesOf,
  viewOf,
  withInventory,
} from "@vibest/state/watch-state"
import type { AsyncContext } from "gpui-kit"

import { httpClient } from "./http-client.ts"
import { hubCounts, type HubData, hubEvent, hubInventory, type HubLists, hubListed, NO_HUB } from "./hub-data.ts"
import { SseResponse } from "./sse.ts"
import { requestFor, type Success } from "./vibest-api.ts"
import { CACHE, VIEW } from "./view-state-slots.ts"

const RETRY_MS = 3000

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
  readonly lists: (environmentId: string, local: boolean) => Promise<Lists & HubLists>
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

const sharedHub = (host: FeedHost): HubData => {
  const raw = host.read(CACHE.hub)

  return raw === "" ? NO_HUB : JSON.parse(raw)
}

export class VibestFeed {
  state: WatchedState
  hub: HubData
  written: (Published & { readonly hub: HubData }) | null = null
  run = 0
  order: ListOrder | null = null

  constructor(
    readonly host: FeedHost,
    readonly delivered: () => void,
  ) {
    this.state = sharedWatched(host)
    this.hub = sharedHub(host)
  }

  start(cx: AsyncContext): void {
    this.run += 1
    this.state = sharedWatched(this.host)
    this.hub = sharedHub(this.host)
    this.written = null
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

  set(cx: AsyncContext, state: WatchedState, run: number, hub = this.hub): void {
    if (run !== this.run) return

    const next = { ...published(state), hub }
    const before = this.written
    const first = firstDelivery(this.state, state)

    if (next.view !== before?.view) this.host.write(STATE, next.view)

    if (next.kinds !== before?.kinds) this.host.write(VIEW.machineKinds.key, next.kinds)

    if (next.harnesses !== before?.harnesses) this.host.write(HARNESSES, JSON.stringify(next.harnesses))

    if (next.issues !== before?.issues) this.host.write(ISSUES, JSON.stringify(next.issues))

    if (next.replies !== before?.replies) this.host.write(REPLIES, JSON.stringify(next.replies))

    if (hub !== before?.hub) {
      this.host.write(CACHE.hub, JSON.stringify(hub))
      this.host.write(VIEW.hubCounts.key, JSON.stringify(hubCounts(hub)))
    }

    this.state = state
    this.hub = hub
    this.written = next

    if (first) this.delivered()

    cx.notify()
  }

  read(cx: AsyncContext, run: number, order: ListOrder, read: ListRead): void {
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
        task.timer.after(RETRY_MS, (again) => this.read(again, run, order, read))

        return
      }

      const held = order.settle(read)

      if (held !== null)
        this.set(
          task,
          listsRead(this.state, read, lists, held, Date.now()),
          run,
          held.reduce(hubEvent, hubListed(this.hub, id, lists)),
        )
    })
  }

  async watch(cx: AsyncContext, run: number): Promise<void> {
    const d = await this.host.server()

    if (!d) return this.set(cx, { ...this.state, note: NOT_CONNECTED }, run)

    const { path, init } = requestFor(auth(d), "event.subscribe")

    const socket = await httpClient(() => this.host.connect(d.port)).open(path, {
      ...init,
      headers: { ...init.headers, accept: "text/event-stream" },
    })

    const sse = new SseResponse()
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
          this.set(cx, withInventory(this.state, inventory), run, hubInventory(this.hub, inventory))
          initialized = true
        }

        const now = Date.now()
        let state = this.state
        let hub = this.hub

        for (const frame of frames) {
          if (frame.error) return this.set(cx, { ...state, note: RECONNECTING }, run)

          for (const item of frame.result ?? []) {
            const { apply, read } = order.arrive(item)

            state = apply.reduce((next, event) => applyEvent(next, event, now), state)
            hub = apply.reduce(hubEvent, hub)

            if (read !== null) this.read(cx, run, order, read)
          }
        }

        if (state !== this.state || hub !== this.hub) this.set(cx, state, run, hub)
      }
    } finally {
      if (this.order === order) this.order = null
      socket.close()
    }
  }
}
