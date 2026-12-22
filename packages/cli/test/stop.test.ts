import { assert, describe } from "@effect/vitest"
import { authed } from "@vibest/cli/fakes/fakes"
import { asCli, asEntry, client, test as rpcTest } from "@vibest/cli/fakes/rpc-helpers"
import { type TestOptions, type TestServices } from "@vibest/cli/fakes/session"
import { inboxWithStatus } from "@vibest/cli/fakes/sessions-helpers"
import { protocolHeaders } from "@vibest/client/client"
import { withHeaders } from "@vibest/client/unix-http"
import { executionStateOf } from "@vibest/core/database/rows"
import { FakeProcesses } from "@vibest/core/fakes/fake-processes"
import { CLAUDE, AGY, PI } from "@vibest/core/fakes/harnesses"
import { newSessionId } from "@vibest/core/fakes/ids"
import { until, untilVirtual, writeEnd } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { Inbox } from "@vibest/core/inbox"
import { InboxStore } from "@vibest/core/inbox/store"
import { Project } from "@vibest/core/project"
import { Drain } from "@vibest/core/runtime/drain"
import { Session } from "@vibest/core/session"
import { SessionStore } from "@vibest/core/session/store"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { sessionHeaders } from "@vibest/protocol/protocol"
import { SessionId } from "@vibest/schema/id"
import { Stop } from "@vibest/server/stop"
import { Cause, Deferred, Effect, Exit, Fiber, Option, type Schema, type Scope, Stream } from "effect"

const INSTANCE = "00000000-0000-4000-8000-000000000001"

const test = <E>(
  name: string,
  program: Effect.Effect<void, E, TestServices | Project.Service | Scope.Scope>,
  options: TestOptions = {},
) => rpcTest(name, program, { ...options, identity: { instance: INSTANCE } })

const cli = (repo: string) => Effect.flatMap(client, (c) => asCli(c, repo))

const errorOf = <A, E>(exit: Exit.Exit<A, E>) =>
  Exit.isFailure(exit) ? Option.getOrUndefined(Cause.findErrorOption(exit.cause)) : undefined

const tagOf = <A, E extends { readonly _tag: string }>(exit: Exit.Exit<A, E>) =>
  errorOf(exit)?._tag ?? (Exit.isSuccess(exit) ? "success" : "defect")

const stopFromCli = (repo: string) =>
  Effect.gen(function* () {
    const exit = yield* Effect.exit(
      (yield* cli(repo))["server.server"]["server.stop"]({ payload: { instance: INSTANCE } }),
    )

    if (Exit.isSuccess(exit)) return "accepted" as const
    const e = errorOf(exit)

    return e?._tag === "ServerBusy" ? e.blockers : (e?._tag ?? "defect")
  })

const shutdownDone = Effect.flatMap(Stop.Shutdown, Deferred.isDone)
const draining = Effect.flatMap(Drain.Service, (d) => until(d.phase, (p) => p === "draining"))

const stopOnceIdle = (repo: string) =>
  Effect.gen(function* () {
    yield* until((yield* Drain.Service).pending, (p) => p.length === 0)

    return yield* joinAdvancingClock(yield* Effect.forkScoped(stopFromCli(repo)))
  })

const joinAdvancingClock = <A, E>(stopping: Fiber.Fiber<A, E>) =>
  untilVirtual(
    Effect.sync(() => stopping.pollUnsafe()),
    (exit) => exit !== undefined,
  ).pipe(Effect.andThen(Fiber.join(stopping)))

const idleMainWithWorker = (repo: string, harness: "pi" | "claude") =>
  Effect.gen(function* () {
    const sessionStore = yield* SessionStore.Service
    const herdr = yield* FakeRuntime
    yield* herdr.seedAgent("wC:p1")
    const raw = yield* client

    const { sessionId, projectId } = yield* (yield* asCli(raw, repo))["server.session"]["session.claim"]({
      headers: {},
      payload: {
        agent: "coordinator",
        harness,
        harnessSession: "new",
        terminal: { id: "wC:p1" },
      },
    })

    if (harness === "claude") yield* sessionStore.noteConversation(sessionId, "claude-session")
    const c = authed(raw, sessionHeaders({ sessionId, projectId: String(projectId) }))

    const ran = yield* c["server.session"]["session.run"]({
      payload: { agent: "general", callerEnv: {}, harness: "pi", prompt: "work" },
    })

    const worker = SessionId.make(ran.sessionId)

    yield* until(
      sessionStore.getSession(worker),
      (row) => (row?.process?.placedAt ?? null) !== null && row?.status === "working",
    )

    return {
      sessionStore,
      inboxStore: yield* InboxStore.Service,
      herdr,
      c,
      sessionId: SessionId.make(sessionId),
      worker,
      projectId: (yield* sessionStore.projectOfSession(sessionId))!,
    }
  })

describe("server.stop over a real unix socket: only vibestd's own operations block it; agents keep running and queued messages stay for the next vibestd", () => {
  test(
    "the command line only, for this vibestd's instance; once accepted, no change is admitted, settlement included",
    Effect.gen(function* () {
      const repo = yield* makeRepository
      const { c } = yield* idleMainWithWorker(repo, "claude")
      const raw = yield* client
      assert.strictEqual(
        tagOf(
          yield* Effect.exit(
            (yield* asCli(raw, repo))["server.server"]["server.stop"]({ payload: { instance: "another" } }),
          ),
        ),
        "WrongInstance",
      )
      assert.strictEqual(
        tagOf(yield* Effect.exit(c["server.server"]["server.stop"]({ payload: { instance: INSTANCE } }))),
        "Forbidden",
      )
      assert.isFalse(yield* shutdownDone)

      assert.strictEqual(yield* stopOnceIdle(repo), "accepted")
      assert.isTrue(yield* shutdownDone)
      const user = yield* cli(repo)
      assert.strictEqual(
        tagOf(
          yield* Effect.exit(
            user["server.session"]["session.run"]({
              payload: { agent: "general", callerEnv: {}, harness: "pi", prompt: "x" },
            }),
          ),
        ),
        "ServerStopping",
      )
      assert.strictEqual(
        tagOf(
          yield* Effect.exit(
            user["server.session"]["session.claim"]({
              headers: {},
              payload: {
                agent: "coordinator",
                harness: "claude",
                harnessSession: "new",
                terminal: { id: "test/late" },
              },
            }),
          ),
        ),
        "ServerStopping",
      )
      assert.strictEqual(
        tagOf(
          yield* Effect.exit(
            withHeaders(raw["server.hook"]["hook.executionEnd"]({ params: { harness: "pi" }, payload: "{}" }), {
              ...protocolHeaders(),
              "vibest-session-id": "x",
            }),
          ),
        ),
        "ServerStopping",
      )
      assert.strictEqual(yield* stopFromCli(repo), "ServerStopping")
      assert.isAbove(
        (yield* user["server.session"]["session.list"]({ headers: {}, query: {} })).data.length,
        0,
        "reads still answer",
      )
    }),
  )

  test(
    "working agents, a busy root session, an open subscription and queued messages neither block nor change",
    Effect.gen(function* () {
      const repo = yield* makeRepository
      const { sessionStore, inboxStore, herdr, c, worker } = yield* idleMainWithWorker(repo, "pi")
      yield* herdr.updateAgent("wC:p1", (a) => ({ ...a, status: "working" }))
      const user = yield* cli(repo)
      yield* user["server.session"]["session.send"]({
        headers: {},
        params: { sessionId: worker },
        payload: { text: "keep the exact task" },
      })
      const pending = yield* inboxStore.pendingInbox(worker)
      const session = yield* sessionStore.getSession(worker)
      const closed = yield* herdr.callsTo("close")

      const sub = yield* Effect.forkScoped(
        c["server.inbox"]["inbox.subscribe"]({}).pipe(Effect.flatMap(Stream.runDrain)),
      )

      assert.strictEqual(yield* stopOnceIdle(repo), "accepted")
      yield* Fiber.interrupt(sub)
      assert.lengthOf(pending, 1)
      assert.strictEqual(pending[0]!.text, "keep the exact task")
      assert.deepStrictEqual(yield* inboxStore.pendingInbox(worker), pending)
      assert.deepStrictEqual(yield* sessionStore.getSession(worker), session)
      assert.deepStrictEqual(yield* herdr.callsTo("close"), closed)
    }),
  )

  test(
    "a spawn still opening its terminal blocks until the drain times out; reopening does not cancel it",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const sessionStore = yield* SessionStore.Service
      const repo = yield* makeRepository
      const user = yield* cli(repo)
      const spawner = yield* asEntry(yield* client, repo)
      const held = yield* herdr.hold("open")

      const ran = yield* spawner["server.session"]["session.run"]({
        payload: { agent: "general", callerEnv: {}, harness: "pi", prompt: "work" },
      })

      const id = SessionId.make(ran.sessionId)

      yield* held.reached
      const stopping = yield* Effect.forkScoped(stopFromCli(repo))
      yield* draining
      assert.strictEqual(
        tagOf(
          yield* Effect.exit(
            user["server.session"]["session.send"]({
              headers: {},
              params: { sessionId: newSessionId() },
              payload: { text: "x" },
            }),
          ),
        ),
        "ServerStopping",
      )
      const refused = yield* joinAdvancingClock(stopping)
      assert.include(JSON.stringify(refused), `start ${id}`)
      assert.strictEqual(yield* (yield* Drain.Service).phase, "open")
      assert.isFalse(yield* shutdownDone)
      yield* held.release()
      yield* until(sessionStore.getSession(id), (s) => (s ? executionStateOf(s) : undefined) === "open")
      assert.strictEqual(yield* stopOnceIdle(repo), "accepted")
    }),
  )

  test(
    "a Stop is accepted as the last operation leaves, with no clock advance",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const repo = yield* makeRepository
      const held = yield* herdr.hold("open")
      yield* (yield* asEntry(yield* client, repo))["server.session"]["session.run"]({
        payload: {
          agent: "general",
          callerEnv: {},
          harness: "pi",
          prompt: "work",
        },
      })
      yield* held.reached
      const stopping = yield* Effect.forkScoped(stopFromCli(repo))
      yield* draining
      yield* held.release()
      assert.strictEqual(yield* Fiber.join(stopping), "accepted")
    }),
  )

  test(
    "a spawn's start report from its harness hook settles while draining (a fast execution the runtime never shows working): it confirms the launch and the Stop is accepted",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const repo = yield* makeRepository
      const raw = yield* client

      const { sessionId: id } = yield* (yield* asEntry(yield* client, repo))["server.session"]["session.run"]({
        payload: {
          agent: "general",
          callerEnv: {},
          harness: "pi",
          prompt: "work",
        },
      })

      yield* until(herdr.callsTo("open"), (calls) => calls.some((c) => c.argv.at(-1)?.includes("work") === true))
      const stopping = yield* Effect.forkScoped(stopFromCli(repo))
      yield* draining

      const piExtensionHook = (event: Schema.JsonObject) =>
        Effect.forkScoped(
          Effect.exit(
            withHeaders(
              raw["server.hook"]["hook.prompt"]({ params: { harness: "pi" }, payload: JSON.stringify(event) }),
              { ...protocolHeaders(), "vibest-session-id": id },
            ),
          ),
        )

      const open = (yield* (yield* SessionStore.Service).openExecution(id))!
      const prompted = yield* piExtensionHook({ type: "accepted", executionId: open })
      assert.strictEqual(tagOf(yield* Fiber.join(prompted)), "success")
      assert.strictEqual(yield* joinAdvancingClock(stopping), "accepted")
      assert.isTrue(yield* (yield* SessionStore.Service).executionTaken(id))
    }),
    { promptsIgnored: true },
  )

  test(
    "a Send deferred by the drain wakes after a refused Stop, with nothing failed",
    Effect.gen(function* () {
      const repo = yield* makeRepository
      const { sessionStore, herdr, worker } = yield* idleMainWithWorker(repo, "pi")
      const sessions = yield* Session.Service
      const drain = yield* Drain.Service
      yield* herdr.endExecution(worker)
      yield* writeEnd(worker, "pi", { reply: "status: completed" })
      yield* sessions.check(worker)
      yield* until(sessionStore.getSession(worker), (w) => (w ? executionStateOf(w) : undefined) === "completed")
      const leave = drain.track("held short operation")
      const stopping = yield* Effect.forkScoped(stopFromCli(repo))
      yield* draining
      yield* sessions.send(worker, "after reopen")
      assert.isArray(yield* joinAdvancingClock(stopping))
      yield* leave
      yield* until(inboxWithStatus(worker, "delivering"), (rows) => rows.some((r) => r.text === "after reopen"))
      assert.deepStrictEqual(yield* inboxWithStatus(worker, "failed"), [])
    }),
  )

  test(
    "an archive running inside vibestd is counted past its terminal's close; a refusal leaves it running",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const sessionStore = yield* SessionStore.Service
      const sessions = yield* Session.Service
      const repo = yield* makeRepository

      const ran = yield* (yield* asEntry(yield* client, repo))["server.session"]["session.run"]({
        payload: {
          agent: "general",
          callerEnv: {},
          harness: "pi",
          prompt: "work",
        },
      })

      const id = SessionId.make(ran.sessionId)

      yield* until(
        sessionStore.getSession(id),
        (row) => (row?.process?.placedAt ?? null) !== null && row?.status === "working",
      )
      yield* writeEnd(id, "pi", { reply: "status: completed" })
      yield* herdr.endExecution(id)
      yield* sessions.check(id)
      const fake = yield* FakeProcesses
      yield* fake.setTree((yield* sessionStore.getSession(id))!.process!.pid!, undefined)
      const held = yield* fake.holdCwd()
      const removing = yield* Effect.forkScoped(sessions.archive(id))
      yield* held.reached
      const stopping = yield* Effect.forkScoped(stopFromCli(repo))
      yield* draining
      assert.include(JSON.stringify(yield* joinAdvancingClock(stopping)), `session ${id}`)
      assert.isUndefined(removing.pollUnsafe())
      yield* held.release()
      yield* Fiber.join(removing)
      assert.strictEqual(yield* stopOnceIdle(repo), "accepted")
    }),
  )

  test(
    "a take while the Stop drains hands out nothing; after a refused Stop it hands out the batch",
    Effect.gen(function* () {
      const repo = yield* makeRepository
      const { sessionId } = yield* idleMainWithWorker(repo, "claude")
      const inbox = yield* Inbox.Service
      const drain = yield* Drain.Service
      yield* (yield* InboxStore.Service).sendOnce(sessionId, "wait", { type: "vibest" })
      const leave = drain.track("held short operation")
      const stopping = yield* Effect.forkScoped(stopFromCli(repo))
      yield* draining
      assert.isUndefined(yield* inbox.take(sessionId, undefined))
      assert.isArray(yield* joinAdvancingClock(stopping))
      yield* leave
      assert.lengthOf((yield* inbox.take(sessionId, undefined))!.messageIds, 1)
    }),
    { harnesses: [{ ...CLAUDE, delivery: "pull" }, PI, AGY] },
  )

  test(
    "a client that stops waiting for its Stop cancels it: the drain ends and changes are admitted again, its operation untouched",
    Effect.gen(function* () {
      const repo = yield* makeRepository
      const drain = yield* Drain.Service
      const leave = drain.track("still running")
      const stopping = yield* Effect.forkScoped(stopFromCli(repo))
      yield* draining
      yield* Fiber.interrupt(stopping)
      yield* until(drain.phase, (phase) => phase === "open")
      assert.include(yield* drain.pending, "still running")
      const user = yield* cli(repo)
      assert.strictEqual(
        tagOf(
          yield* Effect.exit(
            user["server.session"]["session.send"]({
              headers: {},
              params: { sessionId: newSessionId() },
              payload: { text: "x" },
            }),
          ),
        ),
        "SessionNotFound",
      )
      yield* leave
      assert.isFalse(yield* shutdownDone)
    }),
  )
})
