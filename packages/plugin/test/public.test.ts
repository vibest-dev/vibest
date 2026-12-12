import { Cause, Context as Services, Effect, Exit, Option, Scope, Stream } from "effect"
import { expect, test } from "vitest"

import type { Context } from "../src/builtin/index.ts"
import type { SessionStartBefore } from "../src/domain.ts"
import { fromPublic } from "../src/public/adapter.ts"
import type { StartBefore } from "../src/public/plugin.ts"

const registration = { dispose: Effect.void }

const hostWith = (
  onStart: (callback: Parameters<Context["session"]["hook"]>[1]) => void,
  failed: Context["failed"] = () => undefined,
): Context => ({
  options: {},
  failed,
  agent: { hook: () => Effect.succeed(registration), transform: () => Effect.succeed(registration) },
  tool: { hook: () => Effect.succeed(registration) },
  machine: { hook: () => Effect.succeed(registration) },
  runtime: { transform: () => Effect.succeed(registration) },
  harness: { transform: () => Effect.succeed(registration) },
  subscription: { report: () => Effect.void },
  event: { subscribe: () => Stream.never },
  session: {
    hook: (_, callback) => Effect.sync(() => (onStart(callback), registration)),
    list: () => Effect.succeed([]),
    get: () => Effect.succeed(undefined),
    status: () => Effect.succeed(undefined),
    sentIn: () => Effect.succeed(0),
    send: () => Effect.void,
    stop: () => Effect.succeed(false),
  },
})

const startEvent = (): SessionStartBefore => ({
  directory: "/repo",
  parentSessionId: undefined,
  harnesses: [{ harnessId: "pi", binary: "/bin/pi", status: { type: "available" }, listing: { type: "none" } }],
  subscriptions: [],
  agent: "general",
  prompt: "hello",
  files: [],
  harness: undefined,
  provider: undefined,
  model: undefined,
  machine: "local",
  runtime: undefined,
  parentRuntime: undefined,
})

const runStart = async (decide: (event: StartBefore) => void) => {
  let hook: Parameters<Context["session"]["hook"]>[1] | undefined
  const scope = Scope.makeUnsafe()
  await Effect.runPromise(
    fromPublic({
      id: "t",
      setup: async (ctx) => {
        await ctx.session.hook("start.before", decide)
      },
    })(hostWith((callback) => (hook = callback))).pipe(Scope.provide(scope)),
  )
  const event = startEvent()
  const exit = await Effect.runPromiseExit(hook!(event))
  await Effect.runPromise(Scope.close(scope, Exit.void))

  return { event, exit }
}

const failure = (exit: Exit.Exit<void, unknown>) => (Exit.isFailure(exit) ? String(Cause.squash(exit.cause)) : "")

test("start.before sees only the picked fields and its routing writes reach the event", async () => {
  let seen: ReadonlyArray<string> = []

  const { event, exit } = await runStart((e) => {
    seen = [...Object.keys(e), ...Object.keys(e.harnesses[0]!)]
    e.harness = "pi"
    e.model = "m"
  })

  expect(Exit.isSuccess(exit)).toBe(true)
  expect(seen.toSorted()).toEqual(
    [
      "agent",
      "directory",
      "harness",
      "harnessId",
      "harnesses",
      "model",
      "parentSessionId",
      "prompt",
      "provider",
      "status",
    ].toSorted(),
  )
  expect([event.harness, event.model, event.machine]).toEqual(["pi", "m", "local"])
})

test("start.before fails loudly on a field it may not write, naming the field", async () => {
  const unknown = await runStart((e) => {
    Object.assign(e, { machine: "m2" })
  })

  const readOnly = await runStart((e) => {
    Object.assign(e, { agent: "other" })
  })

  const wrongType = await runStart((e) => {
    Object.assign(e, { harness: 5 })
  })

  expect(failure(unknown.exit)).toContain("machine")
  expect(failure(readOnly.exit)).toContain("agent")
  expect(failure(wrongType.exit)).toContain('["harness"]')
  expect(wrongType.event.harness).toBeUndefined()
})

test("an iterator the plugin closed is not returned again when the plugin unloads", async () => {
  const returns: Array<number> = []
  const scope = Scope.makeUnsafe()

  await Effect.runPromise(
    fromPublic({
      id: "t",
      setup: async (ctx) => {
        for (let i = 0; i < 2; i++) {
          const iterator = ctx.event.subscribe()[Symbol.asyncIterator]()
          const close = iterator.return!
          returns.push(0)
          iterator.return = () => {
            returns[i]!++

            return close()
          }

          await iterator.return()
        }
      },
    })(hostWith(() => {})).pipe(Scope.provide(scope)),
  )
  await Effect.runPromise(Scope.close(scope, Exit.void))

  expect(returns).toEqual([1, 1])
})

test("session.send and session.stop decode their input and name the wrong field; an unknown hook lists the supported ones", async () => {
  const sent: Array<unknown> = []
  const host = hostWith(() => {})
  const scope = Scope.makeUnsafe()
  const outcomes: Array<string> = []

  await Effect.runPromise(
    fromPublic({
      id: "t",
      setup: async (ctx) => {
        const id = "ses_0123456789abABCDEFGHIJKLMN"
        await ctx.session.send(id, { text: "hi" })
        await ctx.session.send(id, JSON.parse('{ "text": 42 }')).catch((e: Error) => outcomes.push(e.message))
        await ctx.session.stop("not-a-session").catch((e: Error) => outcomes.push(e.message))
        await Promise.resolve()
          .then(() => ctx.session.hook(JSON.parse('"end.after"'), () => {}))
          .catch((e: Error) => outcomes.push(e.message))
      },
    })({
      ...host,
      session: { ...host.session, send: (sessionId, input) => Effect.sync(() => void sent.push([sessionId, input])) },
    }).pipe(Scope.provide(scope)),
  )
  await Effect.runPromise(Scope.close(scope, Exit.void))

  expect(sent).toEqual([["ses_0123456789abABCDEFGHIJKLMN", { text: "hi" }]])
  expect(outcomes[0]).toContain("session.send")
  expect(outcomes[0]).toContain('["input"]["text"]')
  expect(outcomes[1]).toContain('["sessionId"]')
  expect(outcomes[2]).toContain('supported: session.hook("start.before")')
})

class Internal extends Services.Service<Internal, { readonly secret: string }>()("vibest/Test/Internal") {}

test("a user Effect plugin runs with only Scope: a built-in service is not reachable even when vibestd has it", async () => {
  const seen: Array<boolean> = []
  const scope = Scope.makeUnsafe()

  await Effect.runPromise(
    fromPublic({
      id: "t",
      effect: () => Effect.map(Effect.serviceOption(Internal), (found) => void seen.push(Option.isSome(found))),
    })(hostWith(() => {})).pipe(Scope.provide(scope), Effect.provideService(Internal, { secret: "s" })),
  )
  await Effect.runPromise(Scope.close(scope, Exit.void))

  expect(seen).toEqual([false])
})

test("a fiber of a user Effect plugin that fails is reported once to vibestd, naming the error", async () => {
  const failures: Array<string> = []
  const scope = Scope.makeUnsafe()

  await Effect.runPromise(
    fromPublic({
      id: "t",
      effect: () =>
        Effect.forkScoped(Effect.andThen(Effect.yieldNow, Effect.die(new Error("loop broke")))).pipe(Effect.asVoid),
    })(
      hostWith(
        () => {},
        (cause) => void failures.push(String(Cause.squash(cause))),
      ),
    ).pipe(Scope.provide(scope)),
  )
  await new Promise((resolve) => setTimeout(resolve, 10))
  await Effect.runPromise(Scope.close(scope, Exit.void))

  expect(failures).toEqual(["Error: loop broke"])
})
