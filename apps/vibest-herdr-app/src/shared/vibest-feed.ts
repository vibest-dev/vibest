import type { Socket } from "net"

import { AUTHORIZATION_HEADER, bearer, PROTOCOL_HEADER } from "@vibest/schema/headers"
import type { HarnessInfo } from "@vibest/schema/session"
import { PROTOCOL } from "@vibest/schema/version"
import type { AsyncContext } from "gpui-kit"

import {
  HARNESS_RETRY_MS,
  harnessesListed,
  harnessListFailed,
  harnessListRetried,
  listingHarnesses,
  unlistedMachines,
} from "./harness-list.ts"
import { SseResponse } from "./sse.ts"
import { target } from "./vibest-api.ts"
import { NOT_CONNECTED, refusalNote, type WatchedState } from "./vibest-model.ts"
import { VIEW } from "./view-state-slots.ts"
import {
  applyFrame,
  firstDelivery,
  harnessListsOf,
  NOTHING_PUBLISHED,
  published,
  RECONNECTING,
  viewOf,
} from "./watch-state.ts"

export const RETRY_MS = 3000

export const STATE = "vibest.state"

export const HARNESSES = "vibest.harnesses"

export const CONNECTING = "Connecting…"

export interface Server {
  readonly url: string
  readonly port: number
  readonly token: string
}

export interface FeedHost {
  readonly server: () => Promise<Server | null>
  readonly connect: (port: number) => Promise<Socket>
  readonly harnesses: (machine: string) => Promise<readonly HarnessInfo[]>
  readonly read: (key: string) => string
  readonly write: (key: string, value: string) => void
}

export const auth = (d: Server) => ({
  [AUTHORIZATION_HEADER]: bearer(d.token),
  [PROTOCOL_HEADER]: String(PROTOCOL),
})

const sharedWatched = (host: FeedHost): WatchedState => ({
  ...viewOf(host.read(STATE), CONNECTING),
  harnesses: harnessListsOf(host.read(HARNESSES)),
  note: CONNECTING,
})

export class VibestFeed {
  state: WatchedState
  written = NOTHING_PUBLISHED
  run = 0
  stream = 0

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

    this.state = state
    this.written = next

    if (first) this.delivered()

    cx.notify()
  }

  listHarnesses(cx: AsyncContext, run: number): void {
    const machines = unlistedMachines(this.state)

    if (machines.length === 0) return

    this.set(cx, machines.reduce(listingHarnesses, this.state), run)

    const stream = this.stream

    for (const machine of machines) {
      cx.spawn(async (task) => {
        const infos = await this.host.harnesses(machine).catch((): null => null)

        if (infos !== null) return this.set(task, harnessesListed(this.state, machine, infos), run)

        this.set(task, harnessListFailed(this.state, machine), run)
        task.timer.after(HARNESS_RETRY_MS, (again) => this.retryHarnesses(again, run, stream, machine))
      })
    }
  }

  retryHarnesses(cx: AsyncContext, run: number, stream: number, machine: string): void {
    if (run !== this.run || stream !== this.stream) return

    this.set(cx, harnessListRetried(this.state, machine), run)
    this.listHarnesses(cx, run)
  }

  async watch(cx: AsyncContext, run: number): Promise<void> {
    const d = await this.host.server()

    if (!d) return this.set(cx, { ...this.state, note: NOT_CONNECTED }, run)

    const socket = await this.host.connect(d.port)
    const sse = new SseResponse()
    const headers = Object.entries(auth(d)).map(([k, v]) => `${k}: ${v}\r\n`)

    this.stream += 1

    await socket.write(
      `GET ${target("watch.subscribe")} HTTP/1.0\r\naccept: text/event-stream\r\n${headers.join("")}\r\n`,
    )

    try {
      for (;;) {
        const bytes = await socket.read()

        if (run !== this.run) return

        if (bytes === null) {
          const note = sse.status === 200 ? RECONNECTING : refusalNote(sse.refusalTag())

          return this.set(cx, { ...this.state, note }, run)
        }

        const frames = sse.push(bytes)

        if (frames.length > 0) {
          this.set(
            cx,
            frames.reduce((state, frame) => applyFrame(state, frame, Date.now()), this.state),
            run,
          )
          this.listHarnesses(cx, run)
        }

        if (frames.some((frame) => frame.error)) return
      }
    } finally {
      socket.close()
    }
  }
}
