import { type Generate, Session } from "@vibest/schema"
import { DecisionRequest } from "@vibest/schema/provider"
import {
  Cause,
  Context as Services,
  Effect,
  Exit,
  Fiber,
  Metric,
  Predicate,
  References,
  Schema,
  Scope,
  Stream,
  Tracer,
} from "effect"

import type { Context as BuiltinContext } from "../builtin/index.ts"
import { ChooseBefore, ChooseWrites, ExecuteBefore, SendInput, StartBefore, StartWrites } from "./events.ts"
import type { SessionRefused, SessionSendFailed, SessionStopFailed, ToolRefused } from "./failures.ts"
import type {
  Cleanup,
  Context,
  EventOf,
  EventType,
  Plugin,
  PromiseContext,
  PromisePlugin,
  PromiseRegistration,
  Registration,
} from "./plugin.ts"

type Awaitable<A> = Promise<A> | A

type Isolate = <A, E>(effect: Effect.Effect<A, E>) => Effect.Effect<A, E>

const isSessionRefused = (cause: unknown): cause is SessionRefused => Predicate.isTagged(cause, "SessionRefused")
const isToolRefused = (cause: unknown): cause is ToolRefused => Predicate.isTagged(cause, "ToolRefused")

type CallFailure = SessionSendFailed | SessionStopFailed | Generate.DecisionError

const CALL_FAILURES: ReadonlyArray<CallFailure["_tag"]> = [
  "SessionSendFailed",
  "SessionStopFailed",
  "InvalidRequest",
  "ModelNotFound",
  "ModelUnsupported",
  "ProviderRequestFailed",
  "ServiceUnavailable",
]

const isCallFailure = (cause: unknown): cause is CallFailure =>
  CALL_FAILURES.some((tag) => Predicate.isTagged(cause, tag))

const refuseSession = (cause: unknown) => (isSessionRefused(cause) ? Effect.fail(cause) : Effect.die(cause))

const refuseTool = (cause: unknown) => (isToolRefused(cause) ? Effect.fail(cause) : Effect.die(cause))

const settle = <A>(callback: () => Awaitable<A>) => Effect.promise(() => Promise.resolve().then(callback))

const attempt = <A>(callback: () => Awaitable<A>) =>
  Effect.tryPromise({ try: () => Promise.resolve().then(callback), catch: (e) => e })

const deepFreeze = <T>(value: T): T => {
  if (!Predicate.isObjectOrArray(value)) return value
  Object.freeze(value)

  for (const child of Object.values(value)) deepFreeze(child)

  return value
}

const sealed = <A extends object>(hook: string, view: A, writable: ReadonlyArray<string>): A => {
  for (const [key, value] of Object.entries(view)) if (!writable.includes(key)) deepFreeze(value)

  const refuse = (key: PropertyKey): never => {
    throw new Error(
      `${hook} may not write ${String(key)}; it may write ${writable.length === 0 ? "nothing" : writable.join(", ")}`,
    )
  }

  const may = (key: PropertyKey) => Predicate.isString(key) && writable.includes(key)

  return new Proxy(view, {
    set: (target, key, value) => (may(key) ? Reflect.set(target, key, value) : refuse(key)),
    defineProperty: (target, key, descriptor) =>
      may(key) ? Reflect.defineProperty(target, key, descriptor) : refuse(key),
    deleteProperty: (_, key) => refuse(key),
  })
}

const checked = <A>(operation: string, decode: () => A) =>
  Effect.try({
    try: decode,
    catch: (e) => new Error(`${operation}: ${e instanceof Error ? e.message : String(e)}`),
  }).pipe(Effect.orDie)

const decides = <Event extends object, View extends object, Writes, E>(
  hook: string,
  contract: {
    readonly view: (input: Event) => View
    readonly writable: ReadonlyArray<string>
    readonly writes: (input: View) => Writes
  },
  event: Event,
  callback: (view: View) => Effect.Effect<void, E>,
) =>
  Effect.gen(function* () {
    const view = sealed(hook, contract.view(event), contract.writable)

    yield* callback(view)
    Object.assign(event, yield* checked(`${hook} wrote a value it may not`, () => contract.writes(view)))
  })

const startBefore = {
  view: Schema.decodeUnknownSync(StartBefore),
  writable: Object.keys(StartWrites.fields),
  writes: Schema.decodeUnknownSync(StartWrites),
}

const chooseBefore = {
  view: Schema.decodeUnknownSync(ChooseBefore),
  writable: Object.keys(ChooseWrites.fields),
  writes: Schema.decodeUnknownSync(ChooseWrites),
}

const executeBefore = Schema.decodeUnknownSync(ExecuteBefore)

const SUPPORTED = [
  'session.hook("start.before")',
  'agent.hook("experimental.choose.before")',
  'tool.hook("experimental.execute.before")',
].join(", ")

const unsupported = (domain: string, name: PropertyKey) =>
  Effect.die(new Error(`unsupported hook ${domain}.hook(${JSON.stringify(String(name))}); supported: ${SUPPORTED}`))

const sendCall = Schema.decodeUnknownSync(Schema.Struct({ sessionId: Session.Id, input: SendInput }))

const stopCall = Schema.decodeUnknownSync(Schema.Struct({ sessionId: Session.Id }))

const decisionCall = Schema.decodeSync(DecisionRequest)

const info = Schema.decodeUnknownSync(Session.Info)

const subscribeStream = (subscribe: BuiltinContext["event"]["subscribe"]): Context["event"]["subscribe"] => {
  function adapted(): Stream.Stream<EventOf<EventType>>
  function adapted<const T extends readonly [EventType, ...ReadonlyArray<EventType>]>(input: {
    readonly types: T
  }): Stream.Stream<EventOf<T[number] & EventType>>
  function adapted(input?: { readonly types?: ReadonlyArray<EventType> }): Stream.Stream<EventOf<EventType>>
  function adapted(input?: { readonly types?: ReadonlyArray<EventType> }): Stream.Stream<EventOf<EventType>> {
    return subscribe(input)
  }

  return adapted
}

const subscribeList = (
  subscribe: Context["event"]["subscribe"],
  iterable: <A>(stream: Stream.Stream<A>) => AsyncIterable<A>,
): PromiseContext["event"]["subscribe"] => {
  function adapted(): AsyncIterable<EventOf<EventType>>
  function adapted<const T extends readonly [EventType, ...ReadonlyArray<EventType>]>(input: {
    readonly types: T
  }): AsyncIterable<EventOf<T[number] & EventType>>
  function adapted(input?: { readonly types?: ReadonlyArray<EventType> }): AsyncIterable<EventOf<EventType>>
  function adapted(input?: { readonly types?: ReadonlyArray<EventType> }): AsyncIterable<EventOf<EventType>> {
    return iterable(subscribe(input))
  }

  return adapted
}

const contextOf = (host: BuiltinContext, isolate: Isolate): Context => ({
  options: host.options,
  session: {
    hook: (name, callback) =>
      name === "start.before"
        ? host.session.hook("start.before", (event) =>
            decides("start.before", startBefore, event, (view) => isolate(callback(view))),
          )
        : unsupported("session", name),
    list: () => Effect.map(host.session.list(), (sessions) => sessions.map((s) => info(s))),
    get: (sessionId) => Effect.map(host.session.get(sessionId), (s) => (s === undefined ? undefined : info(s))),
    send: (sessionId, input) =>
      Effect.flatMap(
        checked("session.send", () => sendCall({ sessionId, input })),
        (call) => host.session.send(call.sessionId, call.input),
      ),
    stop: (sessionId) =>
      Effect.flatMap(
        checked("session.stop", () => stopCall({ sessionId })),
        (call) => host.session.stop(call.sessionId),
      ),
  },
  event: { subscribe: subscribeStream(host.event.subscribe) },
  agent: {
    hook: (name, callback) =>
      name === "experimental.choose.before"
        ? host.agent.hook("experimental.choose.before", (event) =>
            decides("experimental.choose.before", chooseBefore, event, (view) => isolate(callback(view))),
          )
        : unsupported("agent", name),
  },
  tool: {
    hook: (name, callback) =>
      name === "experimental.execute.before"
        ? host.tool.hook("experimental.execute.before", (event) =>
            Effect.flatMap(
              Effect.sync(() => sealed("experimental.execute.before", executeBefore(event), [])),
              (view) => isolate(callback(view)),
            ),
          )
        : unsupported("tool", name),
  },
  experimental: {
    generate: {
      decisions: (request) =>
        Effect.flatMap(
          checked("experimental.generate.decisions", () => decisionCall(request)),
          (call) => host.generate.decisions(call),
        ),
    },
    session: { status: (sessionId) => host.session.status(sessionId) },
  },
})

const promiseContextOf = (context: Context, pluginId: string) =>
  Effect.gen(function* () {
    const scope = yield* Effect.context<Scope.Scope>()
    const run = Effect.runPromiseWith(scope)

    const call = <A>(operation: string, work: () => Promise<A>) =>
      Promise.resolve()
        .then(work)
        .catch((cause: unknown) => {
          if (isCallFailure(cause)) return Promise.reject(Object.assign(cause, { operation, pluginId }))
          const error = cause instanceof Error ? cause : new Error(String(cause))

          return Promise.reject(Object.assign(new Error(error.message, { cause: error }), { operation, pluginId }))
        })

    const register = (registering: Effect.Effect<Registration, never, Scope.Scope>) =>
      run(registering).then((registration): PromiseRegistration => ({ dispose: () => run(registration.dispose) }))

    const iterators = new Set<AsyncIterator<unknown>>()

    const closeIterators = () =>
      Effect.promise(() => Promise.all(Array.from(iterators, (iterator) => iterator.return?.())))

    yield* Effect.addFinalizer(closeIterators)

    const iterable = <A>(stream: Stream.Stream<A>): AsyncIterable<A> => ({
      [Symbol.asyncIterator]: () => {
        const source = Stream.toAsyncIterableWith(stream, scope)[Symbol.asyncIterator]()

        const close = () => {
          iterators.delete(iterator)

          return source.return?.() ?? Promise.resolve({ done: true as const, value: undefined })
        }

        const iterator: AsyncIterator<A> = {
          next: () =>
            source.next().then(
              (result) => (result.done === true ? close().then(() => result) : result),
              (cause: unknown) => close().then(() => Promise.reject(cause)),
            ),
          return: close,
        }

        iterators.add(iterator)

        return iterator
      },
    })

    const log =
      (logAt: (message: string) => Effect.Effect<void>) =>
      (message: string): void =>
        Effect.runSyncWith(scope)(logAt(message))

    const promiseContext: PromiseContext = {
      options: context.options,
      log: {
        debug: log(Effect.logDebug),
        info: log(Effect.logInfo),
        warn: log(Effect.logWarning),
        error: log(Effect.logError),
      },
      session: {
        hook: (name, callback) =>
          register(
            context.session.hook(name, (event) => attempt(() => callback(event)).pipe(Effect.catch(refuseSession))),
          ),
        list: () => call("session.list", () => run(context.session.list())),
        get: (sessionId) => call("session.get", () => run(context.session.get(sessionId))),
        send: (sessionId, input) => call("session.send", () => run(context.session.send(sessionId, input))),
        stop: (sessionId) => call("session.stop", () => run(context.session.stop(sessionId))),
      },
      event: { subscribe: subscribeList(context.event.subscribe, iterable) },
      agent: {
        hook: (name, callback) =>
          register(
            context.agent.hook(name, (event) => attempt(() => callback(event)).pipe(Effect.catch(refuseSession))),
          ),
      },
      tool: {
        hook: (name, callback) =>
          register(context.tool.hook(name, (event) => attempt(() => callback(event)).pipe(Effect.catch(refuseTool)))),
      },
      experimental: {
        generate: {
          decisions: (request) =>
            call("experimental.generate.decisions", () => run(context.experimental.generate.decisions(request))),
        },
        session: { status: (sessionId) => run(context.experimental.session.status(sessionId)) },
      },
    }

    return { promiseContext: Object.freeze(promiseContext), closeIterators }
  })

const scopedFibers = (scope: Scope.Scope): ReadonlyArray<Fiber.Fiber<unknown, unknown>> => {
  if (!Predicate.isTagged(scope.state, "Open")) return []
  const { finalizerKey, finalizers } = scope.state
  const keys = finalizers === undefined ? [finalizerKey] : [...finalizers.keys()]

  return keys.filter((key) => Fiber.isFiber(key))
}

const observers = (fiber: Fiber.Fiber<unknown, unknown>) =>
  Predicate.hasProperty(fiber, "_observers") && Array.isArray(fiber._observers) ? fiber._observers.length : 1

const supervised = (
  scope: Scope.Scope,
  failed: (cause: Cause.Cause<unknown>) => void,
): Metric.FiberRuntimeMetricsService => ({
  recordFiberStart: () => undefined,
  recordFiberEnd: (_, exit) => {
    if (Exit.isSuccess(exit) || Cause.hasInterruptsOnly(exit.cause)) return
    const fiber = scopedFibers(scope).find((scoped) => scoped.pollUnsafe() === exit)

    if (fiber !== undefined && observers(fiber) === 1) failed(exit.cause)
  },
})

const logging = <R>(outer: Services.Context<R>) =>
  Services.pick(References.CurrentLoggers, References.MinimumLogLevel, Tracer.Tracer)(outer)

const isolation = (host: BuiltinContext) =>
  Effect.map(Effect.context<Scope.Scope>(), (outer) =>
    Services.pick(Scope.Scope)(outer).pipe(
      Services.merge(logging(outer)),
      Services.add(Metric.FiberRuntimeMetrics, supervised(Services.get(outer, Scope.Scope), host.failed)),
    ),
  )

const isEffectPlugin = (plugin: Plugin | PromisePlugin): plugin is Plugin =>
  Predicate.hasProperty(plugin, "effect") &&
  Predicate.isFunction(plugin.effect) &&
  !(Predicate.hasProperty(plugin, "setup") && Predicate.isFunction(plugin.setup))

export const fromPublic =
  (plugin: Plugin | PromisePlugin) =>
  (host: BuiltinContext): Effect.Effect<void, never, Scope.Scope> =>
    Effect.gen(function* () {
      const own = yield* isolation(host)

      const isolate: Isolate = (effect) =>
        Effect.updateContext(effect, (outer: Services.Context<never>) => Services.merge(logging(outer), own))

      const context = Object.freeze(contextOf(host, isolate))

      if (isEffectPlugin(plugin))
        return yield* Effect.updateContext(
          Effect.suspend(() => {
            const activation = plugin.effect(context)

            return Effect.isEffect(activation)
              ? activation
              : Effect.die(
                  new Error("effect must return an Effect: write effect: () => Effect.gen(...), not an async function"),
                )
          }),
          (outer: Services.Context<never>) => Services.merge(logging(outer), own),
        )
      const { promiseContext, closeIterators } = yield* promiseContextOf(context, plugin.id)

      yield* Effect.acquireRelease(
        settle(() => plugin.setup(promiseContext)),
        (cleanup: Cleanup | void) =>
          Effect.andThen(
            Effect.uninterruptible(closeIterators()),
            cleanup === undefined ? Effect.void : settle(cleanup),
          ),
        { interruptible: true },
      )
    })

export const toBuiltin = (plugin: Plugin | PromisePlugin) => ({ id: plugin.id, effect: fromPublic(plugin) })
