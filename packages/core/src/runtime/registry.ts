import * as VibestPlugin from "@vibest/plugin/effect"
import { Host } from "@vibest/plugin/host"
import { messageOf } from "@vibest/schema/error"
import { NoRuntime } from "@vibest/schema/session"
import { formatTerminalTarget, type TerminalTarget } from "@vibest/schema/terminal"
import { LayerNode } from "@vibest/util/layer-node"
import { Cause, Context, Duration, Effect, FiberMap, Layer, Match, PubSub, type Scope, Stream } from "effect"

import { type BoundProcess, Bus, RuntimeReset, TerminalExited, TerminalSeen, TerminalState } from "../bus.ts"
import type { HostEnv as PluginHostEnv, RuntimesDomain } from "../plugin/domains.ts"
import * as Registry from "../plugin/registry.ts"
import { SessionStore } from "../session/store.ts"

export * as Runtimes from "./registry.ts"

export type Runtime = VibestPlugin.Runtime.RuntimeDefinition

export type RuntimeStatus = VibestPlugin.Runtime.RuntimeStatus

export type Terminal = TerminalTarget

export type AgentState = VibestPlugin.Runtime.AgentState

export type RuntimeError = VibestPlugin.Runtime.RuntimeError

export const RuntimeError = VibestPlugin.Runtime.RuntimeError

export type RuntimeEvent = VibestPlugin.Runtime.RuntimeEvent

export const formatTerminal = (runtime: Pick<Runtime, "format"> | undefined, terminal: Terminal): string =>
  runtime?.format ? runtime.format(terminal) : formatTerminalTarget(terminal)

const publishRuntimeEvent = (
  bus: Bus.Interface,
  processesAt: ProcessesAt,
  runtime: string,
  event: RuntimeEvent,
): Effect.Effect<void> => {
  switch (event.type) {
    case "state":
      return Effect.flatMap(processesAt(runtime, event.terminal), (processes) =>
        Effect.asVoid(bus.publish(TerminalState, { runtime, terminal: event.terminal, state: event.state, processes })),
      )
    case "exited":
      return Effect.flatMap(processesAt(runtime, event.terminal), (processes) =>
        Effect.asVoid(bus.publish(TerminalExited, { runtime, terminal: event.terminal, processes })),
      )
    case "seen":
      return Effect.asVoid(bus.publish(TerminalSeen, { runtime, terminal: event.terminal }))
    case "reset":
      return Effect.asVoid(bus.publish(RuntimeReset, { runtime }))
  }
}

type ProcessesAt = (runtime: string, terminal: Terminal) => Effect.Effect<ReadonlyArray<BoundProcess>>

export class TerminalProcesses extends Context.Service<TerminalProcesses, ProcessesAt>()("vibest/TerminalProcesses") {}

export const terminalProcessesNode = LayerNode.make({
  service: TerminalProcesses,
  layer: Layer.effect(
    TerminalProcesses,
    Effect.map(SessionStore.Service, (sessionStore) => sessionStore.processesAt),
  ),
  deps: [SessionStore.node],
})

export class HostEnv extends Context.Service<HostEnv, PluginHostEnv>()("vibest/HostEnv") {}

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

const RESUBSCRIBE_BACKOFF = Host.reconnectSchedule({ first: Duration.seconds(1), max: Duration.seconds(30) })

export const make: Effect.Effect<RuntimesDomain, never, Bus.Service | TerminalProcesses | HostEnv | Scope.Scope> =
  Effect.gen(function* () {
    const bus = yield* Bus.Service
    const processesAt = yield* TerminalProcesses
    const env = yield* HostEnv
    const followers = yield* FiberMap.make<string>()
    const defined = new Map<string, Runtime>()
    const added = yield* PubSub.unbounded<ReadonlyArray<string>>()

    const follow = (runtime: Runtime) =>
      runtime.events.pipe(
        Stream.tap((event) => publishRuntimeEvent(bus, processesAt, runtime.id, event)),
        Stream.filter((event) => event.type === "reset"),
        Stream.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Stream.failCause(cause)
            : Stream.fromEffect(Effect.logError(`runtime ${runtime.id} events ended`, cause)).pipe(
                Stream.drain,
                Stream.concat(Stream.fail("reconnect")),
              ),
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

        if (fresh.length > 0) yield* PubSub.publish(added, fresh)
      })

    const registry = Registry.definitions<Runtime>("runtime", reconcile)
    const all = Effect.sync(() => registry.get())

    return {
      transform: registry.transform,
      all,
      find: (id) => (id ? registry.get().find((runtime) => runtime.id === id) : undefined),
      route: Effect.fn("Runtimes.route")((id) =>
        Effect.suspend(() => {
          const loaded = registry.get()
          const found = loaded.find((runtime) => runtime.id === id)

          return found === undefined ? Effect.fail(notLoaded(id, loaded)) : Effect.succeed(found)
        }),
      ),
      statuses: Effect.suspend(() =>
        Effect.forEach(
          registry.get(),
          (runtime) => runtime.status().pipe(Effect.map((status) => ({ runtime, status }))),
          { concurrency: "unbounded" },
        ),
      ),
      online: Effect.fn("Runtimes.online")((runtime) =>
        runtime.status().pipe(
          Effect.catchCause((cause) =>
            Cause.hasInterruptsOnly(cause)
              ? Effect.failCause(cause)
              : Effect.fail(
                  new NoRuntime({
                    message: `the runtime ${runtime.id}'s status could not be read: ${messageOf(Cause.squash(cause))}`,
                  }),
                ),
          ),
          Effect.flatMap((status) =>
            status.status === "online"
              ? Effect.void
              : Effect.fail(
                  new NoRuntime({
                    message: `the runtime ${runtime.id} is ${status.status}${"reason" in status ? ` (${status.reason})` : ""}`,
                  }),
                ),
          ),
        ),
      ),
      added: Stream.fromPubSub(added),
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

export class Service extends Context.Service<Service, Interface>()("vibest/Runtimes") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({ service: Service, layer, deps: [Bus.node, terminalProcessesNode, hostEnvNode] })

export type AgentSeen = AgentState | "absent"

export const stateOf = (seen: AgentSeen): AgentState | undefined => (seen === "absent" ? undefined : seen)

export const reportedWhenUnknown = (seen: AgentSeen, reported: AgentState | "done"): AgentSeen =>
  seen !== "unknown" ? seen : reported === "done" ? "idle" : reported

export const agentState = Effect.fn("Runtimes.agentState")(
  (h: Runtime, terminal: Terminal): Effect.Effect<AgentSeen, RuntimeError> =>
    h.state === undefined
      ? Effect.succeed("unknown")
      : h.state(terminal).pipe(
          Effect.catchTag("RuntimeError", (error) =>
            Match.value(error.code).pipe(
              Match.when("not_found", () => Effect.succeed<AgentSeen>("absent")),
              Match.when("unreachable", () => Effect.fail(error)),
              Match.orElse(() => Effect.succeed<AgentSeen>("unknown")),
            ),
          ),
        ),
)

export const sessionState = (h: Runtime, terminal: Terminal, reported: Effect.Effect<AgentState | "done">) =>
  agentState(h, terminal).pipe(
    Effect.flatMap((seen) => Effect.map(reported, (status) => reportedWhenUnknown(seen, status))),
  )

export const alive = Effect.fn("Runtimes.alive")((h: Runtime, terminal: Terminal): Effect.Effect<boolean> =>
  h.process(terminal).pipe(
    Effect.map((p) => p.running),
    Effect.catchTag("RuntimeError", (error) => Effect.succeed(error.code !== "not_found")),
  ),
)

export const terminalLives = Effect.fn("Runtimes.terminalLives")(
  (h: Runtime, terminal: Terminal): Effect.Effect<boolean> =>
    h.process(terminal).pipe(
      Effect.as(true),
      Effect.catchTag("RuntimeError", (error) => Effect.succeed(error.code !== "not_found")),
    ),
)

export const peekHint = (id: string) => `to see its terminal, run: vibest peek ${id}`

export const paneTail = Effect.fn("Runtimes.paneTail")((h: Runtime, terminal: Terminal | undefined, lines = 30) =>
  terminal
    ? h.read(terminal, lines).pipe(
        Effect.map((text) => text.trim()),
        Effect.orElseSucceed(() => ""),
      )
    : Effect.succeed(""),
)

const TAIL_LINES = 10

const LINE_CHARS = 200

const TAIL_CHARS = 2000

export const shownTail = (text: string, lines = TAIL_LINES) =>
  text
    .split("\n")
    .slice(-lines)
    .map((line) => line.slice(0, LINE_CHARS))
    .join("\n")
    .slice(0, TAIL_CHARS)

export const screenTail = (h: Runtime, terminal: Terminal | undefined, lines = TAIL_LINES) =>
  Effect.map(paneTail(h, terminal, lines), (text) => shownTail(text, lines))

export const terminalShows = (id: string, tail: string) =>
  tail === "" ? `; ${peekHint(id)}` : `\n\nIts terminal shows:\n\n${tail}`

export const runtimesHere = Effect.fn("Runtimes.runtimesHere")((runtimes: RuntimesDomain) =>
  Effect.flatMap(runtimes.statuses, (rows) =>
    Effect.forEach(
      rows,
      ({ runtime, status }) =>
        (runtime.link?.() ?? Effect.succeed(undefined)).pipe(
          Effect.catchCause(() => Effect.succeed(undefined)),
          Effect.map((link) => ({
            kind: runtime.id,
            status: status.status,
            ...("reason" in status && { reason: status.reason }),
            ...(link !== undefined && { link }),
          })),
        ),
      { concurrency: "unbounded" },
    ),
  ),
)

export const machinesListing = Effect.fn("Runtimes.machinesListing")(
  (
    runtimes: RuntimesDomain,
    harnesses: ReadonlyArray<string>,
  ): Effect.Effect<ReadonlyArray<VibestPlugin.MachineInfo>> =>
    runtimes.statuses.pipe(
      Effect.map((rows) => [
        {
          machine: "local",
          runtimes: rows.map(({ runtime, status }) => ({
            kind: runtime.id,
            status: status.status,
            ...("reason" in status && { reason: status.reason }),
          })),
          harnesses,
        },
      ]),
    ),
)
