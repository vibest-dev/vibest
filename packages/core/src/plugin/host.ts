import * as VibestPlugin from "@vibest/plugin/builtin"
import {
  isPublicEventType,
  type PublicDurableEvent,
  type PublicEventOf,
  PublicEvents,
  type PublicEventType,
  toPublic,
} from "@vibest/schema/durable-event-manifest"
import { SessionId } from "@vibest/schema/id"
import { LayerNode } from "@vibest/util/layer-node"
import { Cause, Effect, FiberSet, FileSystem, Layer, Predicate, type PubSub, Schema, type Scope, Stream } from "effect"

import { Agents } from "../agent/registry.ts"
import { Bus, type BusEvent } from "../bus.ts"
import { Config } from "../config.ts"
import { Admission } from "../dispatch/admission.ts"
import { PlatformNode } from "../effect/platform.ts"
import { Harnesses } from "../harness/registry.ts"
import { Subscriptions } from "../harness/subscriptions.ts"
import { Activation, activationNode, Builtins, builtinsNode, DEFAULT_TIMEOUT, type Host } from "../plugin.ts"
import { Generate } from "../provider/generate.ts"
import { Runtimes } from "../runtime/registry.ts"
import { Archive } from "../session/archive.ts"
import { Infos } from "../session/infos.ts"
import { Sends } from "../session/sends.ts"
import { Hooks } from "./hooks.ts"
import type { ContextFor, Input } from "./service.ts"
import type { Candidate } from "./sources.ts"
import { openSources, PluginLoader, pluginLoaderNode } from "./sources.ts"
import { supervise } from "./supervisor.ts"

type Registrations<Spec, Failures extends Record<keyof Spec, unknown>> = {
  readonly [S in keyof Spec]: (
    callback: (event: Spec[S]) => Effect.Effect<void, Failures[S]>,
  ) => Effect.Effect<VibestPlugin.Registration, never, Scope.Scope>
}

const SUPPORTED = Object.entries(VibestPlugin.HOOKS)
  .flatMap(([domain, names]) => names.map((name) => `${domain}.hook("${name}")`))
  .join(", ")

const unsupported = (domain: string, name: PropertyKey) =>
  Effect.die(new Error(`unsupported hook ${domain}.hook(${JSON.stringify(String(name))}); supported: ${SUPPORTED}`))

const hooksIn =
  <Spec, Failures extends Record<keyof Spec, unknown>>(
    domain: string,
    table: Registrations<Spec, Failures>,
  ): VibestPlugin.Hooks<Spec, Failures> =>
  (name, callback) =>
    Object.hasOwn(table, name) ? table[name](callback) : unsupported(domain, name)

const facts = (subscription: PubSub.Subscription<BusEvent>) =>
  Stream.fromSubscription(subscription).pipe(
    Stream.map((event) => ("durable" in event ? toPublic(event) : undefined)),
    Stream.filter(Predicate.isNotUndefined),
  )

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
        Effect.andThen(warned, Effect.map(bus.subscribe([...known].map((type) => ({ type }))), facts)),
      )

    return Stream.unwrap(Effect.map(bus.subscribe(PublicEvents), facts))
  }

  return subscribe
}

const isLocalSessionId = Schema.is(SessionId)

const sessionsFor = (
  infos: Infos.Interface,
  sends: Sends.Interface,
  archive: Archive.Interface,
  hook: VibestPlugin.SessionDomain["hook"],
  plugin: string,
): VibestPlugin.SessionDomain => ({
  hook,
  list: (options) => (options?.stopped ? infos.list({ stopped: true, archived: false }) : infos.list()),
  issuesOf: infos.issuesOf,
  keptByAutomation: infos.keptByAutomation,
  get: (id) =>
    isLocalSessionId(id)
      ? infos.get(id).pipe(Effect.catchTag("SessionNotFound", () => Effect.succeed(undefined)))
      : Effect.succeed(undefined),
  status: (id) =>
    isLocalSessionId(id)
      ? infos.status(id).pipe(Effect.catchTag("SessionNotFound", () => Effect.succeed(undefined)))
      : Effect.succeed(undefined),
  sentIn: (id, execution) => (isLocalSessionId(id) ? infos.sentIn(id, execution) : Effect.succeed(0)),
  workflowStatus: (id) => (isLocalSessionId(id) ? infos.workflowStatus(id) : Effect.succeed(undefined)),
  send: (sessionId, input) => {
    if (!isLocalSessionId(sessionId))
      return Effect.fail(new VibestPlugin.SessionSendFailed({ message: `no session ${sessionId}` }))

    return sends.relay(sessionId, input.text, { type: "plugin", plugin }, input.requestId).pipe(
      Effect.asVoid,
      Effect.mapError((e) => new VibestPlugin.SessionSendFailed({ message: e.message })),
    )
  },
  archive: (id, { idleSinceAt }) =>
    archive
      .archive(id, { actor: { type: "plugin", plugin }, idleSinceAt })
      .pipe(
        Effect.asVoid,
        Effect.catchTags({ SessionBusy: () => Effect.void, SessionArchiveRefused: () => Effect.void }),
      ),
  stop: (id, options) => {
    if (!isLocalSessionId(id)) return Effect.fail(new VibestPlugin.SessionStopFailed({ message: `no session ${id}` }))

    return archive.stop(id, { type: "plugin", plugin }, options?.idleSinceAt).pipe(
      Effect.map((out) => out.stopped),
      Effect.mapError((e) => new VibestPlugin.SessionStopFailed({ message: e.message })),
    )
  },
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
  const generate = yield* Generate.Service
  const run = yield* FiberSet.makeRuntime()

  const contextFor: ContextFor = ({ plugin, activation, options, stats }: Input) => {
    const failed = (cause: Cause.Cause<unknown>) => {
      stats.crashed++
      const error = Cause.squash(cause)
      stats.lastError = `fiber failed: ${error instanceof Error ? error.message : Cause.pretty(cause)}`
      run(Effect.logError(`plugin ${plugin}: a fiber failed`, cause))
    }

    const register = <N extends Hooks.Name>(
      name: N,
      callback: Hooks.Entry<N>["callback"],
      runtime: string | undefined = undefined,
    ) => hooks.register(name, { plugin, activation, stats, runtime, callback })

    const hook = hooksIn<VibestPlugin.SessionHooks, VibestPlugin.SessionFailures>("session", {
      "start.before": (callback) => register("session.start.before", callback),
    })

    const agentHook = hooksIn<VibestPlugin.AgentHooks, VibestPlugin.AgentFailures>("agent", {
      "experimental.choose.before": (callback) => register("agent.experimental.choose.before", callback),
    })

    const toolHook = hooksIn<VibestPlugin.ToolHooks, VibestPlugin.ToolFailures>("tool", {
      "experimental.execute.before": (callback) => register("tool.experimental.execute.before", callback),
    })

    const environment: VibestPlugin.EnvironmentDomain["hook"] = (name, callback, options) => {
      if (name !== "connect.after" && name !== "remove.after") return unsupported("environment", name)

      return register(`environment.${name}`, callback, options?.runtime)
    }

    return {
      options,
      failed,
      agent: { hook: agentHook, transform: agents.transformFor(plugin) },
      tool: { hook: toolHook },
      environment: { hook: environment },
      runtime: { transform: runtimes.transform },
      harness: { transform: harnesses.transform },
      subscription: { report: (input) => subscriptions.report(input) },
      event: { subscribe: factsFor(bus, plugin) },
      generate: { decisions: generate.decisions },
      session: sessionsFor(infos, sends, archive, hook, plugin),
    }
  }

  return contextFor
})

export const withContexts = (host: Host) =>
  Effect.map(make, (contextFor) => ({
    ...host,
    activate: (candidates: ReadonlyArray<Candidate>) => host.activate(candidates, contextFor),
  }))

const rejected = (host: Host, fs: FileSystem.FileSystem) => (cause: unknown) =>
  Effect.gen(function* () {
    const message = cause instanceof Error ? cause.message : String(cause)
    const stack = cause instanceof Error ? (cause.stack ?? message) : message

    const owner =
      Predicate.hasProperty(cause, "pluginId") && Predicate.isString(cause.pluginId) ? cause.pluginId : undefined

    for (const plugin of yield* host.service.list) {
      const real = yield* fs.realPath(plugin.source).pipe(Effect.orElseSucceed(() => plugin.source))

      if (plugin.pluginId !== owner && !stack.includes(real) && !stack.includes(plugin.source)) continue
      yield* host.crashed(plugin.pluginId, `unhandled rejection: ${message}`)

      return yield* Effect.logError(`plugin ${plugin.pluginId}: unhandled rejection`, cause)
    }

    yield* Effect.logError("unhandled rejection", cause)
  })

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const loader = yield* PluginLoader
    yield* loader.prepare
    const { host, opened } = yield* Activation
    yield* loader.rejections.pipe(Stream.runForEach(rejected(host, yield* FileSystem.FileSystem)), Effect.forkScoped)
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
  name: "@vibest/PluginHost",
  layer,
  deps: [
    activationNode,
    builtinsNode,
    pluginLoaderNode,
    Config.node,
    Admission.node,
    Agents.node,
    Bus.node,
    Generate.node,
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
