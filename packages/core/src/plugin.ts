import * as VibestPlugin from "@vibest/plugin/builtin"
import { messageOf } from "@vibest/schema/error"
import { SessionRefused, type Change, PluginInfo, PluginsNotActive, TraceEntry } from "@vibest/schema/plugin"
import { Bounded } from "@vibest/util/bounded"
import { LayerNode } from "@vibest/util/layer-node"
import {
  Cause,
  Clock,
  Context,
  Duration,
  Effect,
  Exit,
  Latch,
  Layer,
  Option,
  Predicate,
  Queue,
  Scope,
  Stream,
} from "effect"

import { defaultHarness, LAUNCH_FIELDS, launchGroup } from "./agent/launch.ts"
import { Agents, agentNotFound } from "./agent/registry.ts"
import { Subscriptions } from "./harness/subscriptions.ts"
import { errorMessage, Hooks } from "./plugin/hooks.ts"
import * as Registry from "./plugin/registry.ts"
import {
  type ContextFor,
  Service,
  type StartInput,
  type StartKind,
  type EnvironmentHook,
  type PluginNote,
  type RunDecision,
} from "./plugin/service.ts"
import { type AnyPlugin, type Candidate, keyOf } from "./plugin/sources.ts"
import { logFailure } from "./reactor.ts"

export * as Plugins from "./plugin.ts"

export { SessionRefused, Change, PluginInfo, PluginsNotActive, Routing, TraceEntry } from "@vibest/schema/plugin"

export { type Candidate, pluginEntries, PluginLoader, pluginLoaderNode } from "./plugin/sources.ts"

export { DEBOUNCE, RECHECK } from "./plugin/supervisor.ts"

export { errorMessage }

export type {
  ContextFor,
  Input,
  Interface,
  EnvironmentHook,
  PluginNote,
  RunDecision,
  StartInput,
  StartKind,
} from "./plugin/service.ts"

export { Service } from "./plugin/service.ts"

export const DEFAULT_TIMEOUT = Duration.seconds(5)
export const ENVIRONMENT_TIMEOUT = Duration.seconds(30)
const ACTIVATION_WAIT = Duration.seconds(10)

type Stats = Hooks.Stats

type Loaded = Candidate & { readonly plugin: AnyPlugin }

export const Builtins = Context.Reference<ReadonlyArray<Candidate>>("@vibest/Plugins/Builtins", {
  defaultValue: () => [],
})

export const builtinsNode = LayerNode.make({
  service: Builtins,
  layer: Layer.succeed(Builtins, []),
  deps: [],
})

export interface ConfiguredDefaults {
  readonly defaultHarness: string | undefined
  readonly defaultAgent: string | undefined
}

const NO_DEFAULTS: ConfiguredDefaults = { defaultHarness: undefined, defaultAgent: undefined }

export const Defaults = Context.Reference<Effect.Effect<ConfiguredDefaults>>("@vibest/Plugins/Defaults", {
  defaultValue: () => Effect.succeed(NO_DEFAULTS),
})

export const defaultsNode = LayerNode.make({
  service: Defaults,
  layer: Layer.succeed(Defaults, Effect.succeed(NO_DEFAULTS)),
  deps: [],
})

type Running = Hooks.Activation & {
  readonly candidate: Loaded
  readonly scope: Scope.Closeable
  broken: string | undefined
}

type ImportFailure = { readonly revision: string; readonly error: string }

type Slot = {
  readonly candidate: Candidate
  readonly running: Running | undefined
  readonly failure: string | undefined
  readonly rollback?: string
  readonly importFailed?: ImportFailure | undefined
  readonly setupFailed: boolean
  readonly loadedAt: number
  readonly stats: Stats
}

const info = (slot: Slot): PluginInfo => {
  const { candidate } = slot
  const running = slot.running?.broken === undefined ? slot.running : undefined
  const failure = slot.running?.broken ?? slot.importFailed?.error ?? slot.failure
  const failedRevision = slot.importFailed?.revision ?? candidate.revision
  const shown = slot.running?.candidate ?? candidate

  return {
    pluginId:
      slot.running?.candidate.plugin.id ?? ("error" in candidate.plugin ? candidate.source : candidate.plugin.id),
    source: candidate.source,
    revision: shown.revision,
    loadedAt: slot.loadedAt,
    status: running ? "active" : "failed",
    ...(failure !== undefined && {
      error: running
        ? `revision ${failedRevision} failed, still running ${shown.revision}: ${failure}`
        : [failure, slot.rollback].filter(Boolean).join("; "),
    }),
    ...slot.stats,
  }
}

const ROUTE = ["prompt", "harness", "provider", "model", "environmentId", "runtime"] as const
const REQUIRED: ReadonlyArray<(typeof ROUTE)[number]> = ["prompt", "environmentId"]

const routed = (before: VibestPlugin.SessionStartBefore, after: VibestPlugin.SessionStartBefore) =>
  ROUTE.filter(
    (field) =>
      JSON.stringify(before[field]) !== JSON.stringify(after[field]) &&
      (after[field] !== undefined || !REQUIRED.includes(field)),
  )

const deepFreeze = <T>(value: T): T => {
  if (!Predicate.isObjectOrArray(value)) return value
  Object.freeze(value)

  for (const child of Object.values(value)) deepFreeze(child)

  return value
}

const readOnly = <T extends object>(event: T): T => deepFreeze(structuredClone(event))

const decide = <V>(
  field: string,
  from: V,
  to: V,
  plugin: string,
  decisions: Record<string, string>,
): typeof Change.Type => {
  const change = {
    field,
    ...(from !== undefined && { from }),
    ...(to !== undefined && { to }),
    ...(decisions[field] && { overwrote: decisions[field] }),
  }

  decisions[field] = plugin

  return change
}

type Broken = { readonly running: Running; readonly refresh: Effect.Effect<void> }

const idOf = (candidate: Candidate): string => ("error" in candidate.plugin ? candidate.source : candidate.plugin.id)

export const makeHost = (options: { readonly timeout?: Duration.Input } = {}) =>
  Effect.gen(function* () {
    const timeout = options.timeout ?? DEFAULT_TIMEOUT
    const root = yield* Effect.scope
    const ready = yield* Latch.make(true)
    const holds = new Set<object>()
    let closed = false
    let slots: ReadonlyArray<Slot> = []
    let pending: ReadonlyArray<string> = []
    let loading: ReadonlyArray<string> = []

    const holdNow = () => {
      if (closed) return Effect.void
      const token = {}
      holds.add(token)
      ready.closeUnsafe()

      return Effect.sync(() => {
        if (holds.delete(token) && holds.size === 0 && !closed) ready.openUnsafe()
      })
    }

    const close = (scope: Scope.Closeable, id: string, level: "error" | "warning" = "error") =>
      Bounded.timeoutWithoutWaiting(Scope.close(scope, Exit.void), root, timeout).pipe(
        Effect.flatMap((exit) =>
          Option.isNone(exit)
            ? Effect.logWarning(`plugin ${id}: teardown timed out; left to finish on its own`)
            : Exit.isFailure(exit.value) && !Cause.hasInterruptsOnly(exit.value.cause)
              ? (level === "error" ? Effect.logError : Effect.logWarning)(
                  "failed to clean up plugin",
                  { "plugin.id": id },
                  exit.value.cause,
                )
              : Effect.void,
        ),
      )

    const broken = yield* Queue.unbounded<Broken>()
    yield* Stream.fromQueue(broken).pipe(
      Stream.runForEach(({ running, refresh }) =>
        Effect.logWarning(`plugin ${running.candidate.plugin.id} disabled: ${running.broken}`).pipe(
          Effect.andThen(close(running.scope, running.candidate.plugin.id, "warning")),
          Effect.andThen(refresh),
          logFailure("plugins: disabling a plugin failed"),
        ),
      ),
      Effect.forkIn(root),
    )

    const subscriptions = yield* Subscriptions.Service
    const hooks = yield* Hooks.Service
    const agents = yield* Agents.Service
    const configured = yield* Defaults

    const setUp = Effect.fnUntraced(function* (candidate: Loaded, stats: Stats, contextFor: ContextFor) {
      const plugin = candidate.plugin
      const scope = yield* Scope.fork(root)
      const running: Running = { candidate, scope, broken: undefined }

      const report = (failure: Registry.Failure, refresh: Effect.Effect<void>) => {
        running.broken = `${failure.state}.transform threw: ${messageOf(failure.cause)}`
        Queue.offerUnsafe(broken, { running, refresh })
      }

      const exit = yield* Bounded.timeoutWithoutWaiting(
        Effect.suspend(() =>
          plugin.effect(contextFor({ plugin: plugin.id, activation: running, options: candidate.options, stats })),
        ).pipe(Scope.provide(scope), Registry.group(report)),
        scope,
        timeout,
      )

      const error = Option.isNone(exit)
        ? "setup timed out"
        : Exit.isFailure(exit.value)
          ? errorMessage(exit.value.cause)
          : undefined

      if (error === undefined) {
        if (!candidate.source.startsWith("builtin:"))
          yield* Effect.log(`plugin ${plugin.id} loaded from ${candidate.source} (revision ${candidate.revision})`)

        return running
      }

      yield* close(scope, plugin.id)
      yield* Effect.logWarning(`plugin ${plugin.id} failed to load: ${error}`)

      return error
    })

    const build = Effect.fnUntraced(function* (
      candidate: Candidate,
      previous: Slot | undefined,
      ids: ReadonlySet<string>,
      contextFor: ContextFor,
    ) {
      const stats = previous?.stats ?? {
        calls: 0,
        changed: 0,
        crashed: 0,
        timedOut: 0,
        refused: 0,
        lastError: undefined,
      }

      const base = {
        candidate,
        running: undefined,
        failure: undefined,
        setupFailed: false,
        loadedAt: yield* Clock.currentTimeMillis,
        stats,
      }

      const plugin = candidate.plugin

      if (!("error" in plugin) && ids.has(plugin.id)) return { ...base, failure: `Duplicate plugin ID: ${plugin.id}` }
      const unchanged = previous !== undefined && keyOf(previous.candidate) === keyOf(candidate)
      const disabled = unchanged ? previous.running?.broken : undefined

      if (disabled !== undefined) return { ...base, failure: disabled, setupFailed: true }

      const outcome =
        "error" in plugin
          ? plugin.error
          : unchanged && previous.setupFailed
            ? previous.failure!
            : yield* setUp({ ...candidate, plugin }, stats, contextFor)

      if (!Predicate.isString(outcome)) return { ...base, running: outcome }
      const failed: Slot = { ...base, failure: outcome, setupFailed: !("error" in plugin) }
      const last = "error" in plugin ? undefined : previous?.running?.candidate

      if (last === undefined) {
        return unchanged && previous.rollback !== undefined ? { ...failed, rollback: previous.rollback } : failed
      }

      const restored = ids.has(last.plugin.id)
        ? `Duplicate plugin ID: ${last.plugin.id}`
        : yield* setUp(last, stats, contextFor)

      return Predicate.isString(restored)
        ? { ...failed, rollback: `revision ${last.revision} not restored: ${restored}` }
        : { ...failed, running: restored }
    })

    const keepRunning = (incoming: ReadonlyArray<Candidate>) => {
      const failures = new Map<string, ImportFailure>()

      const candidates = incoming.map((candidate) => {
        if (!("error" in candidate.plugin)) return candidate

        const kept = slots.find(
          (s) =>
            s.running !== undefined &&
            s.candidate.source === candidate.source &&
            JSON.stringify(s.candidate.options) === JSON.stringify(candidate.options),
        )

        if (kept === undefined) return candidate
        failures.set(candidate.source, { revision: candidate.revision, error: candidate.plugin.error })

        return kept.candidate
      })

      return { candidates, failures }
    }

    const activate = (incoming: ReadonlyArray<Candidate>, contextFor: ContextFor) =>
      Registry.batch(
        Effect.gen(function* () {
          for (const candidate of incoming) {
            const known = slots.some(
              (slot) =>
                slot.candidate.source === candidate.source &&
                (slot.importFailed?.revision === candidate.revision || keyOf(slot.candidate) === keyOf(candidate)),
            )

            if ("error" in candidate.plugin && !known)
              yield* Effect.logWarning(`plugin ${candidate.source} failed to load: ${candidate.plugin.error}`)
          }

          const { candidates, failures } = keepRunning(incoming)
          pending = candidates.map(idOf)
          loading = []
          slots = slots.map((slot) => ({ ...slot, importFailed: failures.get(slot.candidate.source) }))
          let prefix = 0

          while (
            prefix < candidates.length &&
            prefix < slots.length &&
            keyOf(slots[prefix]!.candidate) === keyOf(candidates[prefix]!)
          )
            prefix++
          slots = slots.map((slot, i) => (i < prefix ? { ...slot, candidate: candidates[i]! } : slot))

          if (prefix === candidates.length && prefix === slots.length) return
          const retired = slots.slice(prefix)
          slots = slots.slice(0, prefix)

          for (const slot of retired.toReversed())
            if (slot.running) yield* close(slot.running.scope, slot.running.candidate.plugin.id)
          const ids = new Set(slots.flatMap((s) => (s.running ? [s.running.candidate.plugin.id] : [])))

          for (const candidate of candidates.slice(prefix)) {
            const slot = yield* build(
              candidate,
              retired.find((s) => idOf(s.candidate) === idOf(candidate)),
              ids,
              contextFor,
            )

            if (slot.running) ids.add(slot.running.candidate.plugin.id)
            slots = [...slots, { ...slot, importFailed: failures.get(candidate.source) }]
          }
        }).pipe(Effect.ensuring(Effect.sync(() => (pending = [])))),
      )

    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        closed = true
        holds.clear()
        ready.openUnsafe()
      }).pipe(
        Effect.andThen(
          Registry.shutdown(
            Effect.forEach(
              slots.toReversed(),
              (slot) => (slot.running ? close(slot.running.scope, slot.running.candidate.plugin.id) : Effect.void),
              { discard: true },
            ),
          ),
        ),
      ),
    )

    const settled = ready.await.pipe(Effect.timeoutOption(ACTIVATION_WAIT), Effect.map(Option.isSome))

    const stillLoading = () => {
      const placed = new Set(slots.map((slot) => idOf(slot.running?.candidate ?? slot.candidate)))

      return [...new Set([...loading, ...pending].filter((id) => !placed.has(id)))]
    }

    const admit = <N extends Hooks.Name>(name: N, runtime?: string) =>
      Effect.gen(function* () {
        if (!(yield* settled)) return yield* new PluginsNotActive({ plugins: stillLoading() })

        return hooksOf(name, runtime)
      })

    const refusal = (stopped: Hooks.Stopped) => new SessionRefused({ plugin: stopped.plugin, reason: stopped.reason })

    const hooksOf = <N extends Hooks.Name>(name: N, runtime?: string): ReadonlyArray<Hooks.Entry<N>> =>
      slots.flatMap((s) => (s.running && s.running.broken === undefined ? hooks.get(name, runtime, s.running) : []))

    const withHooks = <A, E>(name: string, f: (trace: Array<TraceEntry>) => Effect.Effect<A, E>) =>
      Effect.gen(function* () {
        const trace: Array<TraceEntry> = []
        const started = yield* Clock.currentTimeMillis

        if (!(yield* settled)) {
          trace.push({
            plugin: "vibest",
            hook: name,
            outcome: "timeout",
            durationMs: (yield* Clock.currentTimeMillis) - started,
            changes: [],
            error: "plugins still activating",
          })
          yield* Effect.logWarning(`${name}: plugins still activating; going on with the active ones`)
        }

        return yield* f(trace)
      })

    const agent = Effect.fn("Plugins.agent")(function* (input: Omit<VibestPlugin.AgentChooseBefore, "agent">) {
      const entries = yield* admit("agent.experimental.choose.before")
      const event: VibestPlugin.AgentChooseBefore = { ...input, agent: undefined }

      const choose = (draft: VibestPlugin.AgentChooseBefore) => {
        event.agent = draft.agent

        return []
      }

      const stopped = yield* Hooks.dispatch(
        "agent.experimental.choose.before",
        entries,
        event,
        choose,
        [],
        root,
        timeout,
      )

      if (stopped !== undefined) return yield* refusal(stopped)

      if (event.agent === undefined && input.parentSessionId === undefined)
        event.agent = (yield* configured).defaultAgent

      if (event.agent === undefined)
        return yield* new SessionRefused({
          plugin: "vibest",
          reason:
            input.parentSessionId === undefined
              ? "no default agent is set; run vibest onboard to choose one, or pass --agent"
              : "no plugin chose an agent; name one with --agent",
        })

      return event.agent
    })

    const start = Effect.fn("Plugins.start")(function* (input: StartInput, kind: StartKind = { type: "new" }) {
      const flags = { harness: input.harness, provider: input.provider, model: input.model }

      if (kind.type === "stored") {
        const { group, decisions } = launchGroup(flags, { group: kind.stored, by: "stored" })

        return {
          prompt: input.prompt,
          ...group,
          environmentId: input.environmentId,
          runtime: input.runtime ?? input.parentRuntime,
          decisions,
          trace: [],
        } satisfies RunDecision
      }

      const definition = agents.find(input.agent)

      if (definition === undefined) return yield* agentNotFound(input.agent, agents)
      const trace: Array<TraceEntry> = []
      const entries = yield* admit("session.start.before")

      return yield* Effect.gen(function* () {
        const base =
          flags.harness !== undefined
            ? undefined
            : definition.harness !== undefined
              ? { group: definition, by: `agent:${definition.id}` }
              : kind.parent?.harness !== undefined
                ? { group: kind.parent, by: "parent" }
                : undefined

        const { group, decisions } = launchGroup(flags, base)
        const fixed: ReadonlyArray<string> = LAUNCH_FIELDS.filter((field) => flags[field] !== undefined)

        const event: VibestPlugin.SessionStartBefore = {
          ...input,
          ...group,
          files: input.files ?? [],
          subscriptions: yield* subscriptions.list,
        }

        const route = (draft: VibestPlugin.SessionStartBefore, plugin: string) => {
          const fields: Array<(typeof ROUTE)[number]> = routed(event, draft).filter((field) => !fixed.includes(field))

          const values: Partial<VibestPlugin.SessionStartBefore> = Object.fromEntries(
            fields.map((field) => [field, structuredClone(draft[field])]),
          )

          const cleared = fields.includes("harness")
            ? (["provider", "model"] as const)
            : fields.includes("provider")
              ? (["model"] as const)
              : []

          for (const field of cleared)
            if (!fixed.includes(field) && !fields.includes(field) && event[field] !== undefined) {
              fields.push(field)
              values[field] = undefined
            }

          const changes = fields.map((field) =>
            decide(field, event[field], values[field], `plugin:${plugin}`, decisions),
          )

          Object.assign(event, values)

          return changes
        }

        const stopped = yield* Hooks.dispatch("session.start.before", entries, event, route, trace, root, timeout)

        if (stopped !== undefined) return yield* refusal(stopped)

        if (event.harness === undefined) {
          event.harness = defaultHarness((yield* configured).defaultHarness, event.harnesses)

          if (event.harness !== undefined) decisions.harness = "default"
        }

        return {
          prompt: event.prompt,
          harness: event.harness,
          provider: event.provider,
          model: event.model,
          environmentId: event.environmentId,
          runtime: event.runtime,
          decisions,
          trace,
        } satisfies RunDecision
      })
    })

    const environment = Effect.fn("Plugins.environment")(function* (
      short: EnvironmentHook,
      input: VibestPlugin.Environment.Info,
      runtime?: string,
    ) {
      const name = `environment.${short}` as const

      return yield* withHooks(name, () =>
        Effect.gen(function* () {
          const notes: Array<PluginNote> = []
          const ran: Array<string> = []

          for (const hook of hooksOf(name, runtime)) {
            const result = yield* Hooks.run(name, hook, readOnly(input), root, ENVIRONMENT_TIMEOUT)

            if (!ran.includes(hook.plugin)) ran.push(hook.plugin)

            if (result.outcome === "ok" && Array.isArray(result.value))
              notes.push(...result.value.map((note) => ({ plugin: hook.plugin, ...note })))

            if (result.outcome !== "timeout" && result.outcome !== "crashed") continue

            const problem =
              result.outcome === "timeout" ? result.error : `plugin ${hook.plugin} crashed: ${result.error}`

            notes.push({ plugin: hook.plugin, message: problem })
            yield* Effect.logWarning(`${name} ${input.name}: ${problem}`)
          }

          return { plugins: ran, notes }
        }),
      )
    })

    const guard = Effect.fn("Plugins.guard")(function* (event: VibestPlugin.ToolExecuteBefore) {
      if (!(yield* settled)) {
        const waiting = stillLoading()

        return `plugins are still activating${waiting.length === 0 ? "" : ` (${waiting.join(", ")})`}; tool call refused.`
      }

      for (const hook of hooksOf("tool.experimental.execute.before")) {
        const ran = yield* Hooks.run("tool.experimental.execute.before", hook, readOnly(event), root, timeout)

        if (ran.outcome === "refused") {
          yield* Effect.log(`plugin ${hook.plugin} tool.experimental.execute.before: refused (${ran.reason})`)

          return ran.reason
        }

        if (ran.outcome === "timeout") {
          yield* Effect.logWarning(`plugin ${hook.plugin} tool.experimental.execute.before: ${ran.error}`)
          continue
        }

        if (ran.outcome === "crashed") {
          yield* Effect.logWarning(`plugin ${hook.plugin} tool.experimental.execute.before crashed`, ran.cause)
          continue
        }
      }

      return undefined
    })

    const list = Effect.sync(() => slots.map(info))

    const crashed = (pluginId: string, error: string) =>
      Effect.sync(() => {
        const stats = slots.find((slot) => slot.running?.candidate.plugin.id === pluginId)?.stats

        if (stats === undefined) return
        stats.crashed++
        stats.lastError = error
      })

    let configProblems: ReadonlyArray<string> = []

    const noteConfig = (problems: ReadonlyArray<string>) =>
      Effect.sync(() => {
        configProblems = problems
      })

    const importing = (sources: ReadonlyArray<string>) => Effect.sync(() => void (loading = sources))

    return {
      service: Service.of({
        agent,
        start,
        guard,
        list,
        configProblems: Effect.sync(() => configProblems),
        settled,
        environment,
      }),
      activate,
      holdNow,
      importing,
      noteConfig,
      crashed,
    }
  })

export type Host = Effect.Success<ReturnType<typeof makeHost>>

export class Activation extends Context.Service<
  Activation,
  { readonly host: Host; readonly opened: Effect.Effect<void> }
>()("@vibest/Plugins/Activation") {}

export const activationNode = LayerNode.make({
  service: Activation,
  layer: Layer.effect(
    Activation,
    Effect.map(makeHost(), (host) => ({ host, opened: host.holdNow() })),
  ),
  deps: [Agents.node, Hooks.node, Subscriptions.node, defaultsNode],
})

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    return (yield* Activation).host.service
  }),
)

export const node = LayerNode.make({ service: Service, layer, deps: [activationNode] })
