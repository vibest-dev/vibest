import type { EventStream } from "@vibest/schema/event-stream"
import { ENVIRONMENT_ID_HEADER } from "@vibest/schema/headers"
import type { VibestEnvironment, WatchedState } from "@vibest/state/vibest-model"
import { Context, Effect, Layer, ManagedRuntime, Stream } from "effect"
import { HttpClient, type HttpClientError } from "effect/http"

import {
  type Api,
  type AppServices,
  LiveEvents,
  promiseApi,
  readyClientLayer,
  ReadyHttp,
  type SignedOut,
  Target,
} from "./api.ts"
import { type Problem, problemOf } from "./connection-problem.ts"
import type { Live } from "./context.ts"
import { listeners } from "./listeners.ts"
import { CONNECTING, hearOf, LiveStore, RETRY_MS } from "./live.ts"
import type { Computer } from "./pairing.ts"

const SLOWEST_RETRY_MS = 30_000

export interface FleetLink {
  readonly computer: Computer
  readonly layer: (signedOut: SignedOut["Service"]) => Layer.Layer<AppServices>
}

export interface Seen {
  readonly state: WatchedState
  readonly at: number
}

export type LastSeen = Readonly<Record<string, Seen>>

export interface SeenComputer {
  readonly computer: Computer
  readonly state: WatchedState
  readonly problem: Problem | null
}

const answers = (seen: SeenComputer): boolean => seen.state.note === ""

const reaches = (seen: SeenComputer, environmentId: string): boolean =>
  seen.state.environments.some((each) => each.environmentId === environmentId && each.status === "connected")

const knows = (seen: SeenComputer, environmentId: string): boolean =>
  seen.state.environments.some((each) => each.environmentId === environmentId)

export const hostOf = <Seen extends SeenComputer>(fleet: readonly Seen[], environmentId: string): Seen | undefined => {
  const direct = fleet.find((each) => each.computer.id === environmentId)

  if (direct !== undefined && answers(direct)) return direct

  return (
    fleet.find((each) => answers(each) && reaches(each, environmentId)) ??
    direct ??
    fleet.find((each) => knows(each, environmentId)) ??
    fleet[0]
  )
}

export type Way = "direct" | "through" | "signed_out"

export const wayOf = (fleet: readonly SeenComputer[], environmentId: string): Way => {
  if (hostOf(fleet, environmentId)?.computer.id === environmentId) return "direct"

  return fleet.some(({ computer, problem }) => computer.id === environmentId && problem?.type === "signed_out")
    ? "signed_out"
    : "through"
}

const STATUS: Readonly<Partial<Record<Problem["type"], VibestEnvironment["status"]>>> = {
  signed_out: "needs_login",
  version: "needs_upgrade",
}

const statusOf = ({ state, problem }: SeenComputer): Pick<VibestEnvironment, "status" | "why"> => {
  if (state.note === "") return { status: "connected" }

  return problem === null
    ? { status: "connecting", why: CONNECTING }
    : { status: STATUS[problem.type] ?? "unreachable", why: problem.message }
}

const asEnvironment = (seen: SeenComputer): VibestEnvironment => ({
  environmentId: seen.computer.id,
  name: seen.computer.name,
  target: { type: "iroh" },
  kind: seen.state.localKind ?? undefined,
  ...statusOf(seen),
})

const environmentsOf = (fleet: readonly SeenComputer[]): readonly VibestEnvironment[] => {
  const ids = new Set(
    fleet.flatMap((each) => [each.computer.id, ...each.state.environments.map((other) => other.environmentId)]),
  )

  return [...ids].flatMap((environmentId) => {
    const host = hostOf(fleet, environmentId)

    if (host === undefined) return []

    if (host.computer.id === environmentId) return [asEnvironment(host)]

    return host.state.environments.flatMap((each) => {
      if (each.environmentId !== environmentId) return []

      return [answers(host) ? each : { ...each, ...statusOf(host) }]
    })
  })
}

export const mergedState = (fleet: readonly SeenComputer[]): WatchedState => {
  const environments = environmentsOf(fleet)
  const [only, ...others] = environments
  const first = fleet[0]?.state.note ?? CONNECTING

  const seenBy =
    (seen: SeenComputer) =>
    ({ environmentId }: { readonly environmentId: string }): boolean =>
      hostOf(fleet, environmentId) === seen

  return {
    projects: fleet.flatMap((each) => each.state.projects.filter(seenBy(each))),
    sessions: fleet.flatMap((each) => each.state.sessions.filter(({ session }) => seenBy(each)(session))),
    harnesses: fleet.flatMap((each) => each.state.harnesses.filter(seenBy(each))),
    issues: fleet.flatMap((each) => each.state.issues.filter(seenBy(each))),
    replies: fleet.flatMap((each) => each.state.replies.filter(seenBy(each))),
    environments,
    localEnvironmentId: only !== undefined && others.length === 0 ? only.environmentId : null,
    localKind: null,
    note: fleet.some(answers) ? "" : first,
  }
}

const sameItems = <T>(before: readonly T[], next: readonly T[]): readonly T[] =>
  before.length === next.length && before.every((each, i) => each === next[i]) ? before : next

const steady = (before: WatchedState, next: WatchedState): WatchedState => ({
  ...next,
  projects: sameItems(before.projects, next.projects),
  sessions: sameItems(before.sessions, next.sessions),
  harnesses: sameItems(before.harnesses, next.harnesses),
  issues: sameItems(before.issues, next.issues),
  replies: sameItems(before.replies, next.replies),
  environments:
    JSON.stringify(before.environments) === JSON.stringify(next.environments) ? before.environments : next.environments,
})

interface Member {
  readonly computer: Computer
  readonly live: LiveStore
  readonly runtime: ManagedRuntime.ManagedRuntime<AppServices, never>
}

class SignedOutRelay {
  live: LiveStore | undefined
}

const join = (link: FleetLink, seen: Seen | undefined, retryMs: number): Member => {
  const relay = new SignedOutRelay()
  const runtime = ManagedRuntime.make(link.layer({ expired: () => relay.live?.signedOut() }))

  const live = new LiveStore(
    promiseApi(runtime),
    retryMs,
    undefined,
    (failure) => problemOf(failure, link.computer),
    SLOWEST_RETRY_MS,
  )

  if (seen !== undefined) live.state = { ...seen.state, note: CONNECTING }

  relay.live = live

  return { computer: link.computer, live, runtime }
}

export class Fleet implements Live {
  readonly members: readonly Member[]
  readonly runtime: ManagedRuntime.ManagedRuntime<AppServices, never>
  readonly api: Api
  state: WatchedState
  readonly changes = listeners()
  readonly events = listeners<[EventStream.Item]>()
  readonly subscribe = this.changes.on
  readonly hear = hearOf(this)
  readonly abort = new AbortController()
  readonly answeredAt: Map<string, number>

  constructor(
    links: readonly FleetLink[],
    seen: LastSeen = {},
    readonly retryMs = RETRY_MS,
  ) {
    this.members = links.map((link) => join(link, seen[link.computer.id], retryMs))
    this.answeredAt = new Map(Object.entries(seen).map(([id, { at }]) => [id, at]))
    this.state = mergedState(this.seen())
    this.runtime = ManagedRuntime.make(this.routedLayer())
    this.api = promiseApi(this.runtime)

    for (const member of this.members) {
      member.live.subscribe(() => this.changed(member))
      member.live.events.on((item) => this.heard(member, item))
    }
  }

  getSnapshot = (): WatchedState => this.state

  seen(): readonly (Member & SeenComputer)[] {
    return this.members.map((member) => ({
      ...member,
      state: member.live.getSnapshot(),
      problem: member.live.problem,
    }))
  }

  lastSeen(): LastSeen {
    return Object.fromEntries(
      this.seen().flatMap(({ computer, state }) => {
        const at = this.answeredAt.get(computer.id)

        return at === undefined ? [] : [[computer.id, { state, at }]]
      }),
    )
  }

  lastAnswer(environmentId: string): number | null {
    const host = hostOf(this.seen(), environmentId)

    return host === undefined || answers(host) ? null : (this.answeredAt.get(host.computer.id) ?? null)
  }

  listReads(environmentId: string): number {
    const host = hostOf(this.seen(), environmentId)

    return host === undefined ? 0 : (host.live.listReads.get(environmentId) ?? 0)
  }

  way(environmentId: string): Way {
    return wayOf(this.seen(), environmentId)
  }

  hostName(environmentId: string): string {
    return hostOf(this.seen(), environmentId)?.computer.name ?? environmentId
  }

  start(): void {
    for (const { live } of this.members) void live.start()
  }

  pause(): void {
    for (const { live } of this.members) live.pause()
  }

  resume(): void {
    for (const { live } of this.members) live.resume()
  }

  retry(): void {
    for (const { live } of this.members) live.retry()
  }

  async refresh(): Promise<void> {
    this.resume()

    await Promise.all(this.members.map(({ live }) => live.refresh()))
  }

  async stop(): Promise<void> {
    this.abort.abort()

    for (const { live } of this.members) live.stop()

    await Promise.all([this.runtime, ...this.members.map((member) => member.runtime)].map((each) => each.dispose()))
  }

  changed({ computer, live }: Member): void {
    if (live.getSnapshot().note === "") this.answeredAt.set(computer.id, Date.now())

    this.state = steady(this.state, mergedState(this.seen()))
    this.changes.tell()
  }

  heard(member: Member, item: EventStream.Item): void {
    if (hostOf(this.seen(), item.environmentId)?.computer.id === member.computer.id) this.events.tell(item)
  }

  routedLayer(): Layer.Layer<AppServices> {
    const services = Effect.flatMap(Target, (headers) => {
      const host = hostOf(this.seen(), headers[ENVIRONMENT_ID_HEADER] ?? "")

      return host === undefined ? Effect.never : host.runtime.contextEffect
    })

    const routed = HttpClient.makeWith<never, never, HttpClientError.HttpClientError, never>(
      (request) =>
        Effect.gen(function* () {
          const http = Context.get(yield* services, ReadyHttp)

          return yield* http.execute(yield* request)
        }),
      Effect.succeed,
    )

    return Layer.merge(
      readyClientLayer.pipe(Layer.provideMerge(Layer.succeed(ReadyHttp, routed))),
      Layer.succeed(LiveEvents, {
        subscribe: (session) =>
          session === undefined
            ? Stream.never
            : Stream.unwrap(Effect.map(services, (each) => Context.get(each, LiveEvents).subscribe(session))),
      }),
    )
  }
}
