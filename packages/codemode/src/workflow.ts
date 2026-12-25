import { CodeMode } from "@vibest/schema/codemode"
import { messageOf } from "@vibest/schema/error"
import { Deferred, Effect, FiberHandle, Option, Predicate, type Schema, type Scope } from "effect"
import { type Diagnostic, Host, Runtime } from "psychoscript/effect"

import { WITHHELD_GLOBALS } from "./service.ts"

export * as WorkflowRuntime from "./workflow.ts"

export interface Failure {
  readonly message: string
}

export interface Agent {
  readonly ask: (args: ReadonlyArray<unknown>) => Effect.Effect<Schema.Json, Failure>
}

export type Start = (args: ReadonlyArray<unknown>, tasks: "one" | "several") => Agent

const COMPUTE_LIMIT = "30 seconds"

const unavailable = (name: string) =>
  `throw new Error("${name} is not available: after a restart the script runs again and must do the same")`

const repeatable = (code: string) => `return await (async (Date) => { ${code}
})(class {
  constructor(...args) { if (args.length === 0) ${unavailable("new Date()")}; return new Date(...args) }
  static now() { ${unavailable("Date.now()")} }
  static parse(text) { return Date.parse(text) }
  static UTC(...parts) { return Date.UTC(...parts) }
}, Math.random = () => { ${unavailable("Math.random()")} })`

const runtimeOf = (start: Start, waited: <A, E>(effect: Effect.Effect<A, E>) => Effect.Effect<A, E>) => {
  const started = new Map<unknown, Agent>()

  const begin = ([options]: ReadonlyArray<unknown>, tasks: "one" | "several") => {
    const shared = Predicate.hasProperty(options, "worktree") ? options.worktree : undefined
    const worktree = Predicate.hasProperty(shared, "ask") ? started.get(shared.ask) : undefined

    return start([worktree === undefined ? options : Object.assign({}, options, { worktree })], tasks)
  }

  const ask = (agent: Agent, args: ReadonlyArray<unknown>) =>
    waited(agent.ask(args)).pipe(Effect.mapError(({ message }) => Host.fail("AgentError", message)))

  const one = ([prompt, given]: ReadonlyArray<unknown>) => {
    if (!Predicate.hasProperty(given, "schema")) return ask(begin([given], "one"), [prompt])
    const { schema, ...options } = given

    return ask(begin([options], "one"), [prompt, { schema }])
  }

  const several = Host.fn(
    (args: ReadonlyArray<unknown>) => {
      const agent = begin(args, "several")
      const own = Host.fn((task: ReadonlyArray<unknown>) => ask(agent, task), { type: "async" })
      started.set(own, agent)

      return { ask: own }
    },
    { takesFunctions: true },
  )

  return Runtime.make({
    globals: () => ({
      ...WITHHELD_GLOBALS,
      crypto: undefined,
      agent: Host.fn(one, { type: "async", takesFunctions: true, properties: { start: several } }),
    }),
    translate: { functions: "drop", promises: "await" },
    reuse: false,
  })
}

const syntax = Runtime.make()

export const check = (code: string): string | undefined => {
  const compiled = syntax.compile(code)

  if (compiled.ok) return undefined
  const { message, location } = compiled.error
  const text = message.split("\n")[0]!.replace(/\.(?: Code must be .*)?$/, "")

  return location === undefined ? text : `${text} (line ${location.line}, col ${location.column})`
}

const failureOf = (code: string, { message, location }: Diagnostic): Failure => {
  const text = message.replace(/(?:\n {4}at .*)+$/, "").replace(/^Error: /, "")
  const ownLine = location !== undefined && location.line <= code.split("\n").length

  return { message: ownLine ? `${text} (line ${location.line})` : text }
}

export const run = Effect.fn("WorkflowRuntime.run")(function* (
  code: string,
  start: Start,
): Effect.fn.Return<Schema.Json, Failure, Scope.Scope> {
  const tooLong = yield* Deferred.make<never, Failure>()
  const computing = yield* FiberHandle.make()
  let waiting = 0

  const watch = FiberHandle.run(
    computing,
    Effect.sleep(COMPUTE_LIMIT).pipe(
      Effect.andThen(
        Deferred.fail(tooLong, { message: `the script computed for ${COMPUTE_LIMIT} without waiting for an agent` }),
      ),
    ),
  )

  const waited = <A, E>(effect: Effect.Effect<A, E>) =>
    Effect.acquireUseRelease(
      Effect.suspend(() => (++waiting === 1 ? FiberHandle.clear(computing) : Effect.void)),
      () => effect,
      () => Effect.suspend(() => (--waiting === 0 ? watch : Effect.void)),
    )

  yield* watch

  const result = yield* Effect.raceFirst(
    runtimeOf(start, waited).execute(repeatable(code)),
    Deferred.await(tooLong),
  ).pipe(Effect.catchDefect((defect) => Effect.fail({ message: messageOf(defect) })))

  if (!result.ok) return yield* Effect.fail(failureOf(code, result.error))
  const value = CodeMode.decodeJsonOption(result.value ?? null)

  return Option.isSome(value) ? value.value : yield* Effect.fail({ message: "the returned value is not JSON" })
}, Effect.scoped)
