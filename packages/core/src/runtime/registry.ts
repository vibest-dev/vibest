import * as VibestPlugin from "@vibest/plugin/builtin"
import { Host } from "@vibest/plugin/host"
import type { Environment } from "@vibest/schema/environment"
import { messageOf } from "@vibest/schema/error"
import type { Runtime as RuntimeRow } from "@vibest/schema/runtime"
import { NoRuntime } from "@vibest/schema/session"
import { formatTerminalTarget, type TerminalTarget } from "@vibest/schema/terminal"
import { LayerNode } from "@vibest/util/layer-node"
import { Cause, Context, Duration, Effect, FiberMap, Layer, Match, PubSub, type Scope, Stream } from "effect"

import { type BoundProcess, Bus, RuntimeChanged, TerminalExited, TerminalState } from "../bus.ts"
import { BOT_RUNTIME } from "../database/rows.ts"
import { Identity } from "../identity.ts"
import type { HostEnv as PluginHostEnv, RuntimesDomain } from "../plugin/domains.ts"
import * as Registry from "../plugin/registry.ts"
import { SessionStore } from "../session/store.ts"

export * as Runtimes from "./registry.ts"

export type Runtime = VibestPlugin.Runtime.RuntimeDefinition

export type RuntimeStatus = VibestPlugin.Runtime.RuntimeStatus

export type Terminal = TerminalTarget

export type AgentStatus = VibestPlugin.Runtime.AgentStatus

export type RuntimeError = VibestPlugin.Runtime.RuntimeError

export const RuntimeError = VibestPlugin.Runtime.RuntimeError

export type RuntimeEvent = VibestPlugin.Runtime.RuntimeEvent

export const formatTerminal = (runtime: Pick<Runtime, "format"> | undefined, terminal: Terminal): string =>
  runtime?.format ? runtime.format(terminal) : formatTerminalTarget(terminal)

const publishRuntimeEvent = (
  bus: Bus.Interface,
  processesAt: ProcessesAt,
  runtime: string,
  event: Extract<RuntimeEvent, { readonly terminal: Terminal }>,
): Effect.Effect<void> => {
  switch (event.type) {
    case "status":
      return Effect.flatMap(processesAt(runtime, event.terminal), (processes) =>
        Effect.asVoid(
          bus.publish(TerminalState, { runtime, terminal: event.terminal, state: event.status, processes }),
        ),
      )
    case "exited":
      return Effect.flatMap(processesAt(runtime, event.terminal), (processes) =>
        Effect.asVoid(bus.publish(TerminalExited, { runtime, terminal: event.terminal, processes })),
      )
  }
}

type ProcessesAt = (runtime: string, terminal: Terminal) => Effect.Effect<ReadonlyArray<BoundProcess>>

export class TerminalProcesses extends Context.Service<TerminalProcesses, ProcessesAt>()("@vibest/TerminalProcesses") {}

export const terminalProcessesNode = LayerNode.make({
  service: TerminalProcesses,
  layer: Layer.effect(
    TerminalProcesses,
    Effect.map(SessionStore.Service, (sessionStore) => sessionStore.processesAt),
  ),
  deps: [SessionStore.node],
})

export class HostEnv extends Context.Service<HostEnv, PluginHostEnv>()("@vibest/HostEnv") {}

export const hostEnvNode = LayerNode.unbound(HostEnv)

const notLoaded = (id: string, loaded: ReadonlyArray<Runtime>) =>
  new NoRuntime({
    message: `the runtime "${id}" is not loaded${loaded.length === 0 ? "" : `; loaded: ${loaded.map((runtime) => runtime.id).join(", ")}`}`,
  })

const sameMembers = (a: Runtime, b: Runtime) => {
  const members = Object.entries(a)
  const others = new Map(Object.entries(b))

  return members.length === others.size && members.every(([key, value]) => others.get(key) === value)
}

const sameRow = (a: RuntimeRow.Status, b: RuntimeRow.Status) =>
  a.status === b.status && a.reason === b.reason && JSON.stringify(a.link) === JSON.stringify(b.link)

const statusOf = (row: RuntimeRow.Status | undefined): RuntimeStatus =>
  row === undefined
    ? { status: "offline", reason: "it has not reported its status yet" }
    : row.status === "online"
      ? { status: "online" }
      : { status: row.status, reason: row.reason ?? row.status }

const RECHECK_WAIT = Duration.seconds(3)

const RESUBSCRIBE_BACKOFF = Host.reconnectSchedule({ first: Duration.seconds(1), max: Duration.seconds(30) })

export const make: Effect.Effect<
  RuntimesDomain,
  never,
  Bus.Service | TerminalProcesses | HostEnv | Identity.Service | Scope.Scope
> = Effect.gen(function* () {
  const bus = yield* Bus.Service
  const self = yield* Identity.Service
  const table = new Map<Environment.Id, Map<string, RuntimeRow.Status>>()

  const report = (environmentId: Environment.Id, row: RuntimeRow.Status) =>
    Effect.suspend(() => {
      const rows = table.get(environmentId) ?? new Map<string, RuntimeRow.Status>()
      const before = rows.get(row.runtime)
      rows.set(row.runtime, row)
      table.set(environmentId, rows)

      return before !== undefined && sameRow(before, row)
        ? Effect.void
        : Effect.asVoid(bus.publish(RuntimeChanged, { environmentId, ...row }))
    })

  const reportHere = (runtime: Runtime, status: RuntimeStatus) =>
    Effect.gen(function* () {
      const link =
        status.status === "online" && runtime.link !== undefined
          ? yield* runtime.link().pipe(Effect.catchCause(() => Effect.succeed(undefined)))
          : undefined

      yield* report(self.id, {
        runtime: runtime.id,
        status: status.status,
        ...("reason" in status && { reason: status.reason }),
        ...(link !== undefined && { link }),
      })
    })

  const rowOf = (runtime: Runtime) => table.get(self.id)?.get(runtime.id)
  const processesAt = yield* TerminalProcesses
  const env = yield* HostEnv
  const followers = yield* FiberMap.make<string>()
  const defined = new Map<string, Runtime>()
  const added = yield* PubSub.unbounded<ReadonlyArray<string>>()
  const mirrors = yield* PubSub.unbounded<void>()

  const follow = (runtime: Runtime) =>
    runtime.events.pipe(
      Stream.tap((event) => {
        if (event.type === "runtime") return reportHere(runtime, event.status)

        if (event.type === "mirrors") return Effect.asVoid(PubSub.publish(mirrors, undefined))

        return publishRuntimeEvent(bus, processesAt, runtime.id, event)
      }),
      Stream.filter((event) => event.type === "runtime"),
      Stream.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Stream.failCause(cause)
          : Stream.fromEffect(
              Effect.logError(`runtime ${runtime.id} events ended`, cause).pipe(
                Effect.andThen(
                  reportHere(runtime, {
                    status: "offline",
                    reason: `its events ended: ${messageOf(Cause.squash(cause))}`,
                  }),
                ),
              ),
            ).pipe(Stream.drain, Stream.concat(Stream.fail("reconnect"))),
      ),
      Stream.retry(RESUBSCRIBE_BACKOFF),
      Stream.runDrain,
      Effect.orDie,
    )

  const reconcile = (list: ReadonlyArray<Runtime>) =>
    Effect.gen(function* () {
      for (const [id, runtime] of defined) {
        const next = list.find((candidate) => candidate.id === id)

        if (next !== undefined && sameMembers(next, runtime)) continue
        defined.delete(id)
        table.get(self.id)?.delete(id)
        yield* FiberMap.remove(followers, id)
      }

      const fresh: Array<string> = []

      for (const runtime of list) {
        if (defined.has(runtime.id)) {
          defined.set(runtime.id, runtime)
          continue
        }

        fresh.push(runtime.id)
        defined.set(runtime.id, runtime)
        yield* FiberMap.run(followers, runtime.id, follow(runtime))
      }

      env.drop(list.flatMap((runtime) => runtime.caller?.env ?? []))

      const terminals = fresh.filter((id) => id !== BOT_RUNTIME)

      if (terminals.length > 0) yield* PubSub.publish(added, terminals)
    })

  const registry = Registry.definitions<Runtime>("runtime", reconcile)
  const terminals = () => registry.get().filter((runtime) => runtime.id !== BOT_RUNTIME)
  const find = (id: string | null | undefined) => (id ? registry.get().find((runtime) => runtime.id === id) : undefined)

  const loaded = (id: string, found: Runtime | undefined) =>
    found === undefined ? Effect.fail(notLoaded(id, terminals())) : Effect.succeed(found)

  return {
    transform: registry.transform,
    all: Effect.sync(terminals),
    find,
    route: Effect.fn("Runtimes.route")((id) => Effect.suspend(() => loaded(id, find(id)))),
    choose: Effect.fn("Runtimes.choose")((id) =>
      Effect.suspend(() => loaded(id, id === BOT_RUNTIME ? undefined : find(id))),
    ),
    statuses: Effect.sync(() => terminals().map((runtime) => ({ runtime, status: statusOf(rowOf(runtime)) }))),
    here: Effect.suspend(() =>
      Effect.forEach(
        terminals(),
        (runtime) => {
          const row = rowOf(runtime) ?? { runtime: runtime.id, ...statusOf(undefined) }

          return row.status !== "online" || runtime.link === undefined
            ? Effect.succeed(row)
            : runtime.link().pipe(
                Effect.catchCause(() => Effect.succeed(undefined)),
                Effect.map((link) => {
                  const { link: _reported, ...rest } = row

                  return link === undefined ? rest : { ...rest, link }
                }),
              )
        },
        { concurrency: "unbounded" },
      ),
    ),
    online: Effect.fn("Runtimes.online")(function* (runtime) {
      if (statusOf(rowOf(runtime)).status !== "online")
        yield* Effect.scoped(
          Effect.gen(function* () {
            const changes = yield* bus.subscribe([RuntimeChanged])

            if (statusOf(rowOf(runtime)).status === "online") return

            if (runtime.recheck !== undefined) yield* runtime.recheck()
            yield* Stream.fromSubscription(changes).pipe(
              Stream.filter((event) => event.data.environmentId === self.id && event.data.runtime === runtime.id),
              Stream.runHead,
              Effect.timeoutOption(RECHECK_WAIT),
            )
          }),
        )
      const status = statusOf(rowOf(runtime))

      if (status.status !== "online")
        return yield* new NoRuntime({
          message: `the runtime ${runtime.id} is ${status.status} (${status.reason})`,
        })
    }),
    at: (environmentId) =>
      Effect.sync(() => {
        const rows = table.get(environmentId)

        return rows === undefined ? undefined : [...rows.values()]
      }),
    heard: (environmentId, rows) =>
      Effect.gen(function* () {
        const kept = table.get(environmentId) ?? new Map<string, RuntimeRow.Status>()
        table.set(environmentId, kept)

        for (const runtime of kept.keys()) if (!rows.some((row) => row.runtime === runtime)) kept.delete(runtime)

        for (const row of rows) yield* report(environmentId, row)
      }),
    report,
    forget: (environmentId) => Effect.sync(() => void table.delete(environmentId)),
    added: Stream.fromPubSub(added),
    mirrors: Stream.fromPubSub(mirrors),
    callers: Effect.sync(() =>
      registry.get().flatMap((runtime) =>
        runtime.caller === undefined
          ? []
          : [
              {
                ...runtime.caller,
                id: runtime.id,
                ...(runtime.name !== undefined && { name: runtime.name }),
              },
            ],
      ),
    ),
  }
})

export type Interface = RuntimesDomain

export class Service extends Context.Service<Service, Interface>()("@vibest/Runtimes") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Bus.node, terminalProcessesNode, hostEnvNode, Identity.node],
})

export type AgentSeen = AgentStatus | "absent"

export const stateOf = (seen: AgentSeen): AgentStatus | undefined => (seen === "absent" ? undefined : seen)

export const busy = (state: AgentSeen) => state === "working" || state === "blocked"

export const atRest = (state: AgentSeen) => state === "idle" || state === "done" || state === "error"

export const agentState = Effect.fn("Runtimes.agentState")(
  (h: Runtime, terminal: Terminal): Effect.Effect<AgentSeen, RuntimeError> =>
    h.agentStatus === undefined
      ? Effect.succeed("unknown")
      : h.agentStatus(terminal).pipe(
          Effect.catchTag("RuntimeError", (error) =>
            Match.value(error.code).pipe(
              Match.when("not_found", () => Effect.succeed<AgentSeen>("absent")),
              Match.when("unreachable", () => Effect.fail(error)),
              Match.orElse(() => Effect.succeed<AgentSeen>("unknown")),
            ),
          ),
        ),
)

export const alive = Effect.fn("Runtimes.alive")((h: Runtime, terminal: Terminal): Effect.Effect<boolean> =>
  h.process(terminal).pipe(
    Effect.map((p) => p.running),
    Effect.catchTag("RuntimeError", (error) => Effect.succeed(error.code !== "not_found")),
  ),
)

export const readHint = (id: string) => `to see its terminal, run: vibest read ${id}`

export const paneTail = Effect.fn("Runtimes.paneTail")((h: Runtime, terminal: Terminal | undefined, lines = 30) =>
  terminal
    ? h.read(terminal, lines).pipe(
        Effect.map((text) => text.trim()),
        Effect.orElseSucceed(() => ""),
      )
    : Effect.succeed(""),
)
