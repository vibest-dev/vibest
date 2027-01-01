import type { Generate } from "@vibest/schema"
import { Environment } from "@vibest/schema/environment"
import { ModelNotFound } from "@vibest/schema/provider"
import { Cause, Context as Services, Effect, Exit, Fiber, Logger, Option, References, Scope, Stream } from "effect"
import { expect, test } from "vitest"

import type { Context } from "../src/builtin/index.ts"
import { SessionRefused, SessionSendFailed, SessionStopFailed, type SessionStartBefore } from "../src/domain.ts"
import { fromPublic } from "../src/public/adapter.ts"
import { define, type Plugin, type StartBefore } from "../src/public/plugin.ts"

const registration = { dispose: Effect.void }

const hostWith = (
  onStart: (callback: Parameters<Context["session"]["hook"]>[1]) => void,
  failed: Context["failed"] = () => undefined,
): Context => ({
  options: {},
  failed,
  agent: { hook: () => Effect.succeed(registration), transform: () => Effect.succeed(registration) },
  tool: { hook: () => Effect.succeed(registration) },
  environment: { hook: () => Effect.succeed(registration) },
  runtime: { transform: () => Effect.succeed(registration) },
  harness: { transform: () => Effect.succeed(registration) },
  subscription: { report: () => Effect.void },
  event: { subscribe: () => Stream.never },
  generate: { decisions: () => Effect.die("unused") },
  session: {
    hook: (_, callback) => Effect.sync(() => (onStart(callback), registration)),
    list: () => Effect.succeed([]),
    get: () => Effect.succeed(undefined),
    status: () => Effect.succeed(undefined),
    sentIn: () => Effect.succeed(0),
    workflowStatus: () => Effect.succeed(undefined),
    issuesOf: () => Effect.succeed(new Map()),
    keptByAutomation: () => Effect.succeed(new Set()),
    archive: () => Effect.void,
    send: () => Effect.void,
    stop: () => Effect.succeed(false),
  },
})

const environmentId = Environment.Id.make("00000000-0000-4000-8000-000000000001")

const startEvent = (): SessionStartBefore => ({
  directory: "/repo",
  parentSessionId: undefined,
  harnesses: [{ harnessId: "pi", binary: "/bin/pi", status: { type: "available" }, listing: { type: "pending" } }],
  subscriptions: [],
  agent: "general",
  prompt: "hello",
  files: ["/project/sessions/child/files/brief.md"],
  harness: undefined,
  provider: undefined,
  model: undefined,
  environmentId,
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
  let files: ReadonlyArray<string> | undefined

  const { event, exit } = await runStart((e) => {
    files = e.files
    seen = [...Object.keys(e), ...Object.keys(e.harnesses[0]!)]
    e.harness = "pi"
    e.model = "m"
  })

  expect(Exit.isSuccess(exit)).toBe(true)
  expect(files).toEqual(event.files)
  expect(seen.toSorted()).toEqual(
    [
      "agent",
      "directory",
      "files",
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
  expect([event.harness, event.model, event.environmentId]).toEqual(["pi", "m", environmentId])
})

test("start.before fails loudly on a field it may not write, naming the field", async () => {
  const unknown = await runStart((e) => {
    Object.assign(e, { extra: "value" })
  })

  const readOnly = await runStart((e) => {
    Object.assign(e, { agent: "other" })
  })

  const wrongType = await runStart((e) => {
    Object.assign(e, { harness: 5 })
  })

  expect(failure(unknown.exit)).toContain("extra")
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
        await ctx.session.send("mb/ses_0123", { text: "hi" }).catch((e: Error) => outcomes.push(e.message))
        await ctx.session.stop("mb/ses_0123").catch((e: Error) => outcomes.push(e.message))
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
  expect(outcomes[2]).toContain('["sessionId"]')
  expect(outcomes[3]).toContain('["sessionId"]')
  expect(outcomes[4]).toContain('supported: session.hook("start.before")')
})

class Internal extends Services.Service<Internal, { readonly secret: string }>()("@vibest/plugin/Test/Internal") {}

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

const failuresOf = async (plugin: Plugin, decorate: (host: Context) => Context = (host) => host) => {
  const failures: Array<string> = []
  let hook: Parameters<Context["session"]["hook"]>[1] | undefined
  const scope = Scope.makeUnsafe()

  const host = hostWith(
    (callback) => (hook = callback),
    (cause) => void failures.push(String(Cause.squash(cause))),
  )

  await Effect.runPromise(fromPublic(plugin)(decorate(host)).pipe(Scope.provide(scope)))
  await new Promise((resolve) => setTimeout(resolve, 10))
  const hookExit = hook === undefined ? undefined : await Effect.runPromiseExit(hook(startEvent()))
  await new Promise((resolve) => setTimeout(resolve, 10))
  await Effect.runPromise(Scope.close(scope, Exit.void))

  return { failures, hookExit }
}

test("a fiber forked into the plugin's scope that fails is reported once to vibestd, naming the error", async () => {
  const { failures } = await failuresOf({
    id: "t",
    effect: () =>
      Effect.forkScoped(Effect.andThen(Effect.yieldNow, Effect.die(new Error("loop broke")))).pipe(Effect.asVoid),
  })

  expect(failures).toEqual(["Error: loop broke"])
})

test("a failure somebody observes is not reported: caught after a timeout, joined, or a hook's own result", async () => {
  const caught = await failuresOf(
    {
      id: "t",
      effect: ({ session }) =>
        session.send("ses_0123456789abABCDEFGHIJKLMN", { text: "hi" }).pipe(
          Effect.timeout("1 second"),
          Effect.catch(() => Effect.void),
        ),
    },
    (host) => ({
      ...host,
      session: { ...host.session, send: () => Effect.fail(new SessionSendFailed({ message: "no such session" })) },
    }),
  )

  const joined = await failuresOf({
    id: "t",
    effect: () =>
      Effect.forkScoped(Effect.andThen(Effect.yieldNow, Effect.fail("joined"))).pipe(
        Effect.flatMap(Fiber.join),
        Effect.catch(() => Effect.void),
      ),
  })

  const refused = await failuresOf({
    id: "t",
    effect: ({ session }) =>
      session
        .hook("start.before", () =>
          Effect.fail(new SessionRefused({ reason: "no" })).pipe(
            Effect.timeout("1 second"),
            Effect.catchTag("TimeoutError", Effect.die),
          ),
        )
        .pipe(Effect.asVoid),
  })

  const crashed = await failuresOf({
    id: "t",
    effect: ({ session }) =>
      session.hook("start.before", () => Effect.die(new Error("hook broke"))).pipe(Effect.asVoid),
  })

  expect([caught.failures, joined.failures, refused.failures, crashed.failures]).toEqual([[], [], [], []])
  expect(refused.hookExit !== undefined && failure(refused.hookExit)).toContain("SessionRefused")
  expect(crashed.hookExit !== undefined && failure(crashed.hookExit)).toContain("hook broke")
})

test("an Effect form whose effect returns a Promise fails at activation, naming the mistake", async () => {
  const plugin: Plugin = { id: "t", effect: () => Effect.void }
  Reflect.set(plugin, "effect", async () => ({}))
  const exit = await Effect.runPromiseExit(fromPublic(plugin)(hostWith(() => undefined)).pipe(Effect.scoped))

  expect(failure(exit)).toContain("effect must return an Effect")
})

test("the Promise form logs through the same loggers as the Effect form", async () => {
  const logged: Array<string> = []
  const logger = Logger.make(({ logLevel, message }) => void logged.push(`${logLevel} ${String(message)}`))

  await Effect.runPromise(
    fromPublic({
      id: "t",
      setup: ({ log }) => {
        log.info("ready")
        log.warn("slow")
      },
    })(hostWith(() => undefined)).pipe(
      Effect.scoped,
      Effect.provideService(References.CurrentLoggers, new Set([logger])),
    ),
  )

  expect(logged).toEqual(["Info ready", "Warn slow"])
})

test("a promise plugin closes event iterators before it awaits the author's cleanup", async () => {
  const order: Array<string> = []
  const scope = Scope.makeUnsafe()

  await Effect.runPromise(
    fromPublic({
      id: "t",
      setup: (ctx) => {
        const consumed = (async () => {
          try {
            for await (const _event of ctx.event.subscribe()) order.push("event")
          } finally {
            order.push("drained")
          }
        })()

        return async () => {
          order.push("cleanup")
          await consumed
          order.push("cleanup-done")
        }
      },
    })(hostWith(() => {})).pipe(Scope.provide(scope)),
  )
  await Effect.runPromise(Scope.close(scope, Exit.void))

  expect(order).toEqual(["cleanup", "drained", "cleanup-done"])
}, 5_000)

test("a promise plugin that fails during setup still closes its event iterators", async () => {
  let returned = 0
  const scope = Scope.makeUnsafe()

  const exit = await Effect.runPromiseExit(
    fromPublic({
      id: "t",
      setup: async (ctx) => {
        const iterator = ctx.event.subscribe()[Symbol.asyncIterator]()
        const close = iterator.return!

        iterator.return = () => {
          returned++

          return close()
        }

        throw new Error("setup broke")
      },
    })(hostWith(() => {})).pipe(Scope.provide(scope)),
  )

  await Effect.runPromise(Scope.close(scope, Exit.void))

  expect(Exit.isFailure(exit)).toBe(true)
  expect(returned).toBe(1)
})

const failingHost = () => {
  const host = hostWith(() => {})

  return {
    ...host,
    session: {
      ...host.session,
      send: () => Effect.fail(new SessionSendFailed({ message: "no such session" })),
      stop: () => Effect.fail(new SessionStopFailed({ message: "was archived" })),
    },
  }
}

test("the Effect form yields SessionSendFailed and the Promise form keeps that tag, naming the plugin", async () => {
  const effectSeen: Array<unknown> = []
  await Effect.runPromise(
    fromPublic({
      id: "effect-plugin",
      effect: ({ session }) =>
        session
          .send("ses_0123456789abABCDEFGHIJKLMN", { text: "hi" })
          .pipe(Effect.catch((error) => Effect.sync(() => void effectSeen.push(error)))),
    })(failingHost()).pipe(Effect.scoped),
  )

  const promiseSeen: Array<unknown> = []
  const scope = Scope.makeUnsafe()
  await Effect.runPromise(
    fromPublic({
      id: "promise-plugin",
      setup: async (ctx) => {
        await ctx.session.send("ses_0123456789abABCDEFGHIJKLMN", { text: "hi" }).then(
          () => promiseSeen.push("ok"),
          (cause: unknown) => promiseSeen.push(cause),
        )
        await ctx.session.stop("ses_0123456789abABCDEFGHIJKLMN").then(
          () => promiseSeen.push("ok"),
          (cause: unknown) => promiseSeen.push(cause),
        )
      },
    })(failingHost()).pipe(Scope.provide(scope)),
  )
  await Effect.runPromise(Scope.close(scope, Exit.void))

  expect(effectSeen[0]).toBeInstanceOf(SessionSendFailed)
  expect(effectSeen[0]).toMatchObject({ message: "no such session" })
  expect(promiseSeen[0]).toBeInstanceOf(SessionSendFailed)
  expect(promiseSeen[0]).toMatchObject({
    message: "no such session",
    operation: "session.send",
    pluginId: "promise-plugin",
  })
  expect(promiseSeen[1]).toBeInstanceOf(SessionStopFailed)
  expect(promiseSeen[1]).toMatchObject({
    message: "was archived",
    operation: "session.stop",
    pluginId: "promise-plugin",
  })
})

test("experimental.generate.decisions gives both forms the answer and the tagged error, and names a wrong field", async () => {
  const request: Generate.DecisionRequest = {
    model: { providerID: "typesafe", id: "judge" },
    input: [{ type: "text", text: "CI is green." }],
    questions: [{ type: "choice", name: "route", instructions: "Where to?", choices: [{ value: "review" }] }],
  }

  const answer: Generate.DecisionResult = {
    answers: [
      {
        type: "choice",
        name: "route",
        choice: "review",
        probabilities: [{ value: "review", probability: 1 }],
        confidence: 1,
      },
    ],
  }

  const missing = { ...request, model: { providerID: "typesafe", id: "nope" } }

  const host: Context = {
    ...hostWith(() => {}),
    generate: {
      decisions: ({ model }) =>
        model.id === "judge"
          ? Effect.succeed({ answers: answer.answers })
          : Effect.fail(new ModelNotFound({ providerId: model.providerID, modelId: model.id, message: "no model" })),
    },
  }

  const effectSeen: Array<unknown> = []
  const promiseSeen: Array<unknown> = []

  await Effect.runPromise(
    fromPublic({
      id: "effect-plugin",
      effect: ({ experimental }) =>
        Effect.gen(function* () {
          effectSeen.push(yield* experimental.generate.decisions(request))
          yield* experimental.generate.decisions(missing)
        }).pipe(Effect.catch((error) => Effect.sync(() => void effectSeen.push(error)))),
    })(host).pipe(Effect.scoped),
  )

  await Effect.runPromise(
    fromPublic({
      id: "promise-plugin",
      setup: async ({ experimental }) => {
        const keep = (cause: unknown) => void promiseSeen.push(cause)
        promiseSeen.push(await experimental.generate.decisions(request))
        await experimental.generate.decisions(missing).catch(keep)
        await experimental.generate.decisions({ ...request, questions: [] }).catch(keep)
      },
    })(host).pipe(Effect.scoped),
  )

  expect(effectSeen[0]).toEqual(answer)
  expect(effectSeen[1]).toBeInstanceOf(ModelNotFound)
  expect(promiseSeen[0]).toEqual(answer)
  expect(promiseSeen[1]).toBeInstanceOf(ModelNotFound)
  expect(promiseSeen[1]).toMatchObject({
    modelId: "nope",
    operation: "experimental.generate.decisions",
    pluginId: "promise-plugin",
  })
  expect(String(promiseSeen[2])).toContain('["questions"]')
})

test("Plugin.define accepts exactly one of effect or setup", () => {
  expect(() => define({ id: "effect-only", effect: () => Effect.void })).not.toThrow()
  expect(() => define({ id: "setup-only", setup: () => undefined })).not.toThrow()
  expect(() =>
    define({
      id: "both",
      effect: () => Effect.void,
      setup: () => undefined,
    } as never),
  ).toThrow(/exactly one of effect or setup/)
  expect(() => define({ id: "neither" } as never)).toThrow(/exactly one of effect or setup/)
})
