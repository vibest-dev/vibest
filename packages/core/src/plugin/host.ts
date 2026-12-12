import * as VibestPlugin from "@vibest/plugin/effect"
import {
  isPublicEventType,
  type PublicDurableEvent,
  type PublicEventOf,
  PublicEvents,
  type PublicEventType,
} from "@vibest/schema/durable-event-manifest"
import { messageOf } from "@vibest/schema/error"
import { LayerNode } from "@vibest/util/layer-node"
import { Effect, Layer, Predicate, type Scope, Stream } from "effect"

import { Agents } from "../agent/registry.ts"
import { Bus } from "../bus.ts"
import { Admission } from "../dispatch/admission.ts"
import { Dispatch } from "../dispatch/dispatch.ts"
import { PlatformNode } from "../effect/platform.ts"
import { Harnesses } from "../harness/registry.ts"
import { Subscriptions } from "../harness/subscriptions.ts"
import { Activation, activationNode, Builtins, builtinsNode, DEFAULT_TIMEOUT, type Host } from "../plugin.ts"
import { Runtimes } from "../runtime/registry.ts"
import { Archive } from "../session/archive.ts"
import { Infos } from "../session/infos.ts"
import { Sends } from "../session/sends.ts"
import { Hooks } from "./hooks.ts"
import type { ContextFor, Input } from "./service.ts"
import type { Candidate } from "./sources.ts"
import { openSources, PluginLoader, pluginLoaderNode } from "./sources.ts"
import { supervise } from "./supervisor.ts"

type Short = keyof VibestPlugin.SessionHooks

type SessionRegistrations = {
  readonly [S in Short]: (
    callback: (event: VibestPlugin.SessionHooks[S]) => Effect.Effect<void, VibestPlugin.SessionFailures[S]>,
  ) => Effect.Effect<VibestPlugin.Registration, never, Scope.Scope>
}

export const factsFor = (bus: Bus.Interface, plugin: string): VibestPlugin.EventDomain["subscribe"] => {
  function subscribe<T extends PublicEventType = PublicEventType>(input?: {
    readonly types?: ReadonlyArray<T>
  }): Stream.Stream<PublicEventOf<T>>
  function subscribe(input?: { readonly types?: ReadonlyArray<PublicEventType> }): Stream.Stream<PublicDurableEvent> {
    const asked = input?.types ?? []
    const known = new Set(asked.filter((type) => isPublicEventType(type)))
    const unknown = asked.filter((type) => !known.has(type))

    const warned =
      unknown.length === 0
        ? Effect.void
        : Effect.logWarning(`plugin ${plugin} event.subscribe: ignoring unknown event types ${unknown.join(", ")}`)

    if (asked.length > 0 && known.size === 0) return Stream.unwrap(Effect.as(warned, Stream.never))

    if (known.size > 0)
      return Stream.unwrap(
        Effect.andThen(
          warned,
          Effect.map(bus.subscribe([...known].map((type) => ({ type }))), Stream.fromSubscription),
        ),
      )

    return Stream.unwrap(Effect.map(bus.subscribe(PublicEvents), Stream.fromSubscription))
  }

  return subscribe
}

const sessionsFor = (
  infos: Infos.Interface,
  sends: Sends.Interface,
  archive: Archive.Interface,
  handoff: Dispatch.Interface["handoff"],
  hook: VibestPlugin.SessionDomain["hook"],
  plugin: string,
): VibestPlugin.SessionDomain => ({
  hook,
  list: () => infos.list(),
  get: (id) => infos.get(id).pipe(Effect.catchTag("SessionNotFound", () => Effect.succeed(undefined))),
  status: (id) => infos.status(id).pipe(Effect.catchTag("SessionNotFound", () => Effect.succeed(undefined))),
  sentIn: infos.sentIn,
  send: (input) =>
    sends.relay(input.to, input.text, { type: "plugin", plugin }, input.request).pipe(
      Effect.asVoid,
      Effect.mapError((e) => new VibestPlugin.SessionSendFailed({ message: e.message })),
    ),
  stop: (id, options) =>
    archive.stop(id, { type: "plugin", plugin }, options?.idleSinceAt).pipe(
      Effect.map((out) => out.stopped),
      Effect.mapError((e) => new VibestPlugin.SessionStopFailed({ message: e.message })),
    ),
  handoff: (id, choice) =>
    handoff(id, choice, { type: "plugin", plugin }).pipe(
      Effect.map((out) => out.message),
      Effect.mapError((e) => new VibestPlugin.SessionHandoffFailed({ message: messageOf(e) })),
    ),
})

export const make = Effect.gen(function* () {
  const hooks = yield* Hooks.Service
  const subscriptions = yield* Subscriptions.Service
  const runtimes = yield* Runtimes.Service
  const harnesses = yield* Harnesses.Service
  const agents = yield* Agents.Service
  const bus = yield* Bus.Service
  const infos = yield* Infos.Service
  const sends = yield* Sends.Service
  const archive = yield* Archive.Service
  const dispatch = yield* Dispatch.Service

  const contextFor: ContextFor = ({ plugin, activation, options, stats }: Input) => {
    const register = <N extends Hooks.Name>(
      name: N,
      callback: Hooks.Entry<N>["callback"],
      runtime: string | undefined = undefined,
    ) => hooks.register(name, { plugin, activation, stats, runtime, callback })

    const sessionRegistrations: SessionRegistrations = {
      "agent.choose": (callback) => register("session.agent.choose", callback),
      "start.before": (callback) => register("session.start.before", callback),
      "tool.execute.before": (callback) => register("session.tool.execute.before", callback),
    }

    const hook: VibestPlugin.SessionDomain["hook"] = (short, callback) => {
      if (!Predicate.isString(short) || !Object.hasOwn(sessionRegistrations, short)) {
        return Effect.die(
          new Error(
            `unsupported hook ${JSON.stringify(`session.${String(short)}`)}; supported: ${Object.keys(
              sessionRegistrations,
            )
              .map((s) => `session.${s}`)
              .join(", ")}`,
          ),
        )
      }

      return sessionRegistrations[short](callback)
    }

    const machine: VibestPlugin.MachineDomain["hook"] = (name, callback, options) => {
      if (name !== "connect.after" && name !== "remove.after")
        return Effect.die(
          new Error(
            `unsupported hook ${JSON.stringify(`machine.${String(name)}`)}; supported: machine.connect.after, machine.remove.after`,
          ),
        )

      return register(`machine.${name}`, callback, options?.runtime)
    }

    return {
      options,
      agent: { transform: agents.transformFor(plugin) },
      machine: { hook: machine },
      runtime: { transform: runtimes.transform },
      harness: { transform: harnesses.transform },
      subscription: { report: (input) => subscriptions.report(input) },
      event: { subscribe: factsFor(bus, plugin) },
      session: sessionsFor(infos, sends, archive, dispatch.handoff, hook, plugin),
    }
  }

  return contextFor
})

export const withContexts = (host: Host) =>
  Effect.map(make, (contextFor) => ({
    ...host,
    activate: (candidates: ReadonlyArray<Candidate>) => host.activate(candidates, contextFor),
  }))

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    yield* (yield* PluginLoader).prepare
    const { host, opened } = yield* Activation
    const bound = yield* withContexts(host)
    const concurrency = yield* Admission.Service
    const sources = yield* openSources(DEFAULT_TIMEOUT)

    yield* supervise(bound, yield* Builtins, {
      ...sources,
      operations: Effect.tap(sources.operations, (read) =>
        Effect.andThen(concurrency.configure(read.concurrency), bound.noteConfig(read.problems)),
      ),
    })
    yield* opened
  }),
)

export const node = LayerNode.make({
  name: "vibest/PluginHost",
  layer,
  deps: [
    activationNode,
    builtinsNode,
    pluginLoaderNode,
    Admission.node,
    Dispatch.node,
    Agents.node,
    Bus.node,
    Harnesses.node,
    Hooks.node,
    Runtimes.node,
    Sends.node,
    Archive.node,
    Subscriptions.node,
    Infos.node,
    PlatformNode.digest,
    PlatformNode.fileSystem,
    PlatformNode.layout,
    PlatformNode.path,
  ],
})
