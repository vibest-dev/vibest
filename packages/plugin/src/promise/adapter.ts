import { Effect, Predicate, type Scope, Stream } from "effect"

import type { Context as EffectContext } from "../builtin/index.ts"
import type { Registration as EffectRegistration, Transform } from "../builtin/registration.ts"
import type {
  AgentFailures,
  AgentHooks,
  SessionFailures,
  SessionHooks,
  SessionRefused,
  ToolFailures,
  ToolHooks,
  ToolRefused,
} from "../domain.ts"
import type { Cleanup, Context, Plugin } from "./plugin.ts"
import type { Definitions, Registration } from "./registration.ts"

type Awaitable<A> = Promise<A> | A

const isSessionRefused = (cause: unknown): cause is SessionRefused => Predicate.isTagged(cause, "SessionRefused")
const isToolRefused = (cause: unknown): cause is ToolRefused => Predicate.isTagged(cause, "ToolRefused")

const settle = <A>(callback: () => Awaitable<A>) => Effect.promise(() => Promise.resolve().then(callback))

type FailureHandlers<Spec, Failures extends Record<keyof Spec, unknown>> = {
  readonly [N in keyof Spec]: (cause: unknown) => Effect.Effect<never, Failures[N]>
}

const refuseSession = (cause: unknown) => (isSessionRefused(cause) ? Effect.fail(cause) : Effect.die(cause))

const refuseTool = (cause: unknown) => (isToolRefused(cause) ? Effect.fail(cause) : Effect.die(cause))

const sessionFailures: FailureHandlers<SessionHooks, SessionFailures> = { "start.before": refuseSession }

const agentFailures: FailureHandlers<AgentHooks, AgentFailures> = { "experimental.choose.before": refuseSession }

const toolFailures: FailureHandlers<ToolHooks, ToolFailures> = { "experimental.execute.before": refuseTool }

const refusable = <E, A>(failure: (cause: unknown) => Effect.Effect<never, E>, callback: () => Awaitable<A>) =>
  Effect.tryPromise({ try: () => Promise.resolve().then(callback), catch: (e) => e }).pipe(Effect.catch(failure))

export const fromPromise =
  (plugin: Plugin) =>
  (host: EffectContext): Effect.Effect<void, never, Scope.Scope> =>
    Effect.gen(function* () {
      const scope = yield* Effect.context<Scope.Scope>()
      const run = Effect.runPromiseWith(scope)

      const register = (registering: Effect.Effect<EffectRegistration, never, Scope.Scope>) =>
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

      const definitions = <Editor>(domain: { readonly transform: Transform<Editor> }): Definitions<Editor> => ({
        transform: (callback) => register(domain.transform(callback)),
      })

      const context: Context = {
        options: host.options,
        agent: {
          hook: (name, callback) =>
            register(host.agent.hook(name, (event) => refusable(agentFailures[name], () => callback(event)))),
          transform: (callback) => register(host.agent.transform(callback)),
        },
        tool: {
          hook: (name, callback) =>
            register(host.tool.hook(name, (event) => refusable(toolFailures[name], () => callback(event)))),
        },
        machine: {
          hook: (name, callback, options) =>
            register(host.machine.hook(name, (event) => settle(() => callback(event)), options)),
        },
        runtime: definitions(host.runtime),
        harness: definitions(host.harness),
        subscription: { report: (input) => run(host.subscription.report(input)) },
        event: { subscribe: (input) => iterable(host.event.subscribe(input)) },
        session: {
          hook: (name, callback) =>
            register(host.session.hook(name, (event) => refusable(sessionFailures[name], () => callback(event)))),
          list: () => run(host.session.list()),
          get: (id) => run(host.session.get(id)),
          status: (id) => run(host.session.status(id)),
          sentIn: (sessionId, executionId) => run(host.session.sentIn(sessionId, executionId)),
          send: (input) => run(host.session.send(input)),
          stop: (id, options) => run(host.session.stop(id, options)),
          handoff: (id, choice) => run(host.session.handoff(id, choice)),
        },
      }

      yield* Effect.acquireRelease(
        settle(() => plugin.setup(context)),
        (cleanup: Cleanup | void) => (cleanup === undefined ? Effect.void : settle(cleanup)),
        { interruptible: true },
      )
    })
