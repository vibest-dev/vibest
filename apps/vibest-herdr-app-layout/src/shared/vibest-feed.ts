import type { Socket } from "net"

import { AUTHORIZATION_HEADER, bearer, PROTOCOL_HEADER } from "@vibest/schema/headers"
import { PROTOCOL } from "@vibest/schema/version"
import { NOT_CONNECTED, refusalNote, sessionKey, type WatchedState, withAway } from "@vibest/state/vibest-model"
import {
  applyEvent,
  type Details,
  detailsRead,
  harnessListsOf,
  issuesOf,
  ListOrder,
  type ListRead,
  projectsRead,
  type Published,
  published,
  RECONNECTING,
  repliesOf,
  type Rows,
  rowsRead,
  viewOf,
  withInventory,
  withMachines,
} from "@vibest/state/watch-state"
import type { AsyncContext } from "gpui-kit"

import { httpClient } from "./http-client.ts"
import { hubCounts, type HubData, hubEvent, hubInventory, type HubLists, hubListed } from "./hub-data.ts"
import { SseResponse } from "./sse.ts"
import { requestFor, type Success } from "./vibest-api.ts"
import { VIEW } from "./view-state-slots.ts"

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

export interface FeedLists extends Details, HubLists {
  readonly vibestdVersion?: string
}

export interface FeedHost {
  readonly server: () => Promise<Server | null>
  readonly connect: (port: number) => Promise<Socket>
  readonly read: (key: string) => string
  readonly write: (key: string, value: string) => void
  readonly inventory: () => Promise<Success<"environment.list">>
  readonly projects?: (environmentId: string) => Promise<Rows["projects"]>
  readonly rows: (environmentId: string) => Promise<Rows>
  readonly lists: (
    environmentId: string,
    local: boolean,
    known: HubData["requests"],
    rows: Promise<Rows>,
  ) => Promise<FeedLists>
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

const sharedHub = (host: FeedHost): HubData => ({
  requests: [],
  attention: VIEW.attention.parse(host.read(VIEW.attention.key)),
  automations: VIEW.hub.parse(host.read(VIEW.hub.key))?.automations ?? [],
})

export class VibestFeed {
  state: WatchedState
  hub: HubData
  written: (Published & { readonly hub: HubData; readonly counts: string }) | null = null
  revision = 0
  stopped = false
  order: ListOrder | null = null
  machines = ""
  asked = 0
  connected = false
  lost = false
  projectReads = new Set<string>()

  constructor(readonly host: FeedHost) {
    this.state = sharedWatched(host)
    this.hub = sharedHub(host)
  }

  start(cx: AsyncContext): void {
    this.set(this.state)
    this.follow(cx)
  }

  stop(): void {
    this.stopped = true
  }

  follow(cx: AsyncContext): void {
    if (this.stopped) return

    this.lost = this.connected
    this.connected = false

    cx.spawn(async (task) => {
      await this.watch(task).catch(() => this.set({ ...this.state, note: this.awayNote() }))
      task.timer.after(this.connected ? 0 : RETRY_MS, (again) => this.follow(again))
    })
  }

  awayNote(): string {
    return this.state.note === "" || this.lost ? RECONNECTING : NOT_CONNECTED
  }

  set(state: WatchedState, hub = this.hub): void {
    if (this.stopped) return

    const before = this.written
    const asking = new Set(hub.requests.map(sessionKey))

    const sessions = state.sessions.map((agent) =>
      withAway(
        state,
        asking.has(sessionKey(agent.session))
          ? { ...agent, session: { ...agent.session, needs: "answer" as const } }
          : agent,
      ),
    )

    const next = { ...published({ ...state, sessions }), hub, counts: JSON.stringify(hubCounts(hub, state)) }

    if (next.view !== before?.view) this.host.write(STATE, next.view)

    if (next.kinds !== before?.kinds) this.host.write(VIEW.machineKinds.key, next.kinds)

    if (next.harnesses !== before?.harnesses) this.host.write(HARNESSES, JSON.stringify(next.harnesses))

    if (next.issues !== before?.issues) this.host.write(ISSUES, JSON.stringify(next.issues))

    if (next.replies !== before?.replies) this.host.write(REPLIES, JSON.stringify(next.replies))

    if (hub.attention !== before?.hub.attention) this.host.write(VIEW.attention.key, JSON.stringify(hub.attention))

    if (hub.requests !== before?.hub.requests) this.revision += 1

    if (hub.automations !== before?.hub.automations || hub.requests !== before?.hub.requests)
      this.host.write(VIEW.hub.key, JSON.stringify({ automations: hub.automations, revision: this.revision }))

    if (next.counts !== before?.counts) this.host.write(VIEW.hubCounts.key, next.counts)

    this.state = state
    this.hub = hub
    this.written = next
  }

  machinesChanged(machines: string): void {
    if (machines === this.machines) return

    this.machines = machines
    void this.askMachines().catch(() => {})
  }

  async askMachines(): Promise<void> {
    const asked = ++this.asked
    const { data } = await this.host.inventory()

    if (asked === this.asked) this.set(withMachines(this.state, data))
  }

  readProjects(environmentId: string): void {
    if (
      this.stopped ||
      this.host.projects === undefined ||
      this.projectReads.has(environmentId) ||
      this.order?.held.has(environmentId)
    ) {
      return
    }

    this.projectReads.add(environmentId)
    void this.host
      .projects(environmentId)
      .then(
        (projects) => {
          if (!this.stopped && !this.order?.held.has(environmentId))
            this.set(projectsRead(this.state, environmentId, projects, Date.now()))
        },
        (): void => undefined,
      )
      .finally(() => {
        this.projectReads.delete(environmentId)
      })
  }

  read(cx: AsyncContext, order: ListOrder, read: ListRead): void {
    if (this.stopped || order !== this.order || !order.current(read)) return

    cx.spawn(async (task) => {
      const id = read.environmentId
      const local = id === this.state.localEnvironmentId
      const peer = this.state.environments.find((e) => e.environmentId === id)

      const rows = this.host.rows(id)

      const lists = await Promise.all([
        this.host.lists(id, local, this.hub.requests, rows),
        rows.then((listed) => this.show(order, read, listed)),
        !local && (!peer?.here || peer.status !== "connected") ? this.askMachines() : undefined,
      ]).then(
        ([rows]) => rows,
        (): null => null,
      )

      if (this.stopped || order !== this.order || !order.current(read)) return

      if (lists === null) {
        task.timer.after(RETRY_MS, (again) => this.read(again, order, read))

        return
      }

      const held = order.settle(read)

      if (held === null) return

      if (lists.vibestdVersion !== undefined) this.host.write(VIEW.vibestdVersion.key, lists.vibestdVersion)

      this.set(
        detailsRead(this.state, read, lists, held, Date.now()),
        held.reduce(hubEvent, hubListed(this.hub, id, lists)),
      )
    })
  }

  show(order: ListOrder, read: ListRead, rows: Rows): void {
    if (this.stopped || order !== this.order) return

    const held = order.show(read)

    if (held !== null) this.set(rowsRead(this.state, read, rows, held, Date.now()), held.reduce(hubEvent, this.hub))
  }

  async watch(cx: AsyncContext): Promise<void> {
    const d = await this.host.server()

    if (!d) return this.set({ ...this.state, note: this.awayNote() })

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

        if (this.stopped) return

        if (bytes === null) {
          if (sse.status === 200) return this.set({ ...this.state, note: RECONNECTING })

          const { tag, version, protocol, generation } = sse.refusal()

          this.host.write(VIEW.vibestdVersion.key, version)

          return this.set({ ...this.state, note: refusalNote(tag, protocol, PROTOCOL, generation) })
        }

        const frames = sse.push(bytes)

        if (!initialized && sse.status === 200) {
          const asked = ++this.asked
          const inventory = await this.host.inventory()

          if (this.stopped) return
          this.set(withInventory(this.state, inventory), hubInventory(this.hub, inventory))
          initialized = true
          this.connected = true

          if (asked !== this.asked) void this.askMachines().catch(() => {})
        }

        const now = Date.now()
        let state = this.state
        let hub = this.hub

        for (const frame of frames) {
          if (frame.error) return this.set({ ...state, note: RECONNECTING })

          for (const item of frame.result ?? []) {
            const { apply, read } = order.arrive(item)

            state = apply.reduce((next, event) => applyEvent(next, event, now), state)
            hub = apply.reduce(hubEvent, hub)

            if (read !== null) this.read(cx, order, read)
          }
        }

        if (state !== this.state || hub !== this.hub) this.set(state, hub)
      }
    } finally {
      if (this.order === order) this.order = null
      socket.close()
    }
  }
}
