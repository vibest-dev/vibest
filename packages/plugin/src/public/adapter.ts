import { SessionId } from "@vibest/schema/id"
import { PluginContext } from "@vibest/schema/plugin-context"
import { Effect, Predicate, Schema, type Scope, Stream } from "effect"

import type { Context as BuiltinContext } from "../builtin/index.ts"
import type { Registration as BuiltinRegistration } from "../builtin/registration.ts"
import type { SessionRefused, ToolRefused } from "../domain.ts"
import { ChooseBefore, ChooseWrites, ExecuteBefore, SessionInfo, StartBefore, StartWrites } from "./events.ts"
import type { Cleanup, Context, Plugin, Registration } from "./plugin.ts"

type Awaitable<A> = Promise<A> | A

const isSessionRefused = (cause: unknown): cause is SessionRefused => Predicate.isTagged(cause, "SessionRefused")
const isToolRefused = (cause: unknown): cause is ToolRefused => Predicate.isTagged(cause, "ToolRefused")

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

const decision = <V, A>(hook: string, decode: (input: V) => A, view: V) =>
  Effect.try({
    try: () => decode(view),
    catch: (e) => new Error(`${hook} wrote a value it may not: ${e instanceof Error ? e.message : String(e)}`),
  }).pipe(Effect.orDie)

const decides = <Event extends object, View extends object, Writes>(
  hook: string,
  contract: {
    readonly view: (input: Event) => View
    readonly writable: ReadonlyArray<string>
    readonly writes: (input: View) => Writes
  },
  event: Event,
  callback: (view: View) => Awaitable<void>,
) =>
  Effect.gen(function* () {
    const view = sealed(hook, contract.view(event), contract.writable)

    yield* attempt(() => callback(view)).pipe(Effect.catch(refuseSession))
    Object.assign(event, yield* decision(hook, contract.writes, view))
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

const SUPPORTED = [
  'session.hook("start.before")',
  'agent.hook("experimental.choose.before")',
  'tool.hook("experimental.execute.before")',
].join(", ")

const unsupported = (domain: string, name: PropertyKey): never => {
  throw new Error(`unsupported hook ${domain}.hook(${JSON.stringify(String(name))}); supported: ${SUPPORTED}`)
}

const sendCall = Schema.decodeUnknownSync(Schema.Struct({ sessionId: SessionId, input: PluginContext.SendInput }))

const stopCall = Schema.decodeUnknownSync(Schema.Struct({ sessionId: SessionId }))

export const fromPublic =
  (plugin: Plugin) =>
  (host: BuiltinContext): Effect.Effect<void, never, Scope.Scope> =>
    Effect.gen(function* () {
      const scope = yield* Effect.context<Scope.Scope>()
      const run = Effect.runPromiseWith(scope)

      const call = <A>(operation: string, work: () => Promise<A>) =>
        Promise.resolve()
          .then(work)
          .catch((cause: Error) =>
            Promise.reject(
              Object.assign(new Error(`${operation}: ${cause.message}`, { cause }), { pluginId: plugin.id }),
            ),
          )

      const register = (registering: Effect.Effect<BuiltinRegistration, never, Scope.Scope>) =>
        run(registering).then((registration): Registration => ({ dispose: () => run(registration.dispose) }))

      const iterators = new Set<AsyncIterator<unknown>>()
      yield* Effect.addFinalizer(() =>
        Effect.promise(() => Promise.all(Array.from(iterators, (iterator) => iterator.return?.()))),
      )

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

      const info = Schema.decodeUnknownSync(SessionInfo)

      const context: Context = {
        options: host.options,
        session: {
          hook: (name, callback) =>
            name === "start.before"
              ? register(
                  host.session.hook("start.before", (event) => decides("start.before", startBefore, event, callback)),
                )
              : unsupported("session", name),
          list: () =>
            call("session.list", () => run(host.session.list())).then((sessions) => sessions.map((s) => info(s))),
          get: (sessionId) =>
            call("session.get", () => run(host.session.get(sessionId))).then((s) =>
              s === undefined ? undefined : info(s),
            ),
          send: (sessionId, input) =>
            call("session.send", () => {
              const checked = sendCall({ sessionId, input })

              return run(host.session.send(checked.sessionId, checked.input))
            }),
          stop: (sessionId) => call("session.stop", () => run(host.session.stop(stopCall({ sessionId }).sessionId))),
        },
        event: { subscribe: (input) => iterable(host.event.subscribe(input)) },
        agent: {
          hook: (name, callback) =>
            name === "experimental.choose.before"
              ? register(
                  host.agent.hook("experimental.choose.before", (event) =>
                    decides("experimental.choose.before", chooseBefore, event, callback),
                  ),
                )
              : unsupported("agent", name),
        },
        tool: {
          hook: (name, callback) =>
            name === "experimental.execute.before"
              ? register(
                  host.tool.hook("experimental.execute.before", (event) =>
                    attempt(() =>
                      callback(
                        sealed("experimental.execute.before", Schema.decodeUnknownSync(ExecuteBefore)(event), []),
                      ),
                    ).pipe(Effect.catch(refuseTool)),
                  ),
                )
              : unsupported("tool", name),
        },
        experimental: {
          session: {
            status: (sessionId) => run(host.session.status(sessionId)),
          },
        },
      }

      yield* Effect.acquireRelease(
        settle(() => plugin.setup(Object.freeze(context))),
        (cleanup: Cleanup | void) => (cleanup === undefined ? Effect.void : settle(cleanup)),
        { interruptible: true },
      )
    })
