import { assert, describe, it } from "@effect/vitest"
import { executionStateOf, exitedAt, pidOf } from "@vibest/core/database/rows"
import { InboxStore } from "@vibest/core/inbox/store"
import { peekHint } from "@vibest/core/runtime/registry"
import { Session } from "@vibest/core/session"
import { SessionLive, type Restarted } from "@vibest/core/session/live"
import { detailOf } from "@vibest/core/session/replies"
import { noticeEnvelope } from "@vibest/core/session/replies"
import { CONTINUE, continueText, RESTART_TIMEOUT } from "@vibest/core/session/restart"
import { SessionStore } from "@vibest/core/session/store"
import { KIND as RUNTIME } from "@vibest/runtime-herdr/terminal-runtime"
import { VibestCommand } from "@vibest/schema/layout"
import { PROTOCOL } from "@vibest/schema/version"
import {
  CLAUDE,
  CURSOR,
  entryPending,
  eventsOf,
  PI,
  FakeProcesses,
  FakeRuntime,
  makeRepository,
  restartSessions,
  testLayer,
  type TestServices,
  until,
  untilVirtual,
  writeEnd,
  projectOf,
} from "@vibest/testkit/fakes"
import { Clock, Effect, Fiber, Ref, type Scope } from "effect"
import { TestClock } from "effect/testing"

import { daemonPlan } from "../src/update.ts"
import { VERSION } from "../src/version.ts"

const test = <E>(name: string, program: Effect.Effect<void, E, TestServices | Scope.Scope>) =>
  it.effect(name, () =>
    program.pipe(Effect.provide(testLayer({ harnesses: [{ ...PI, delivery: "pull" }, CLAUDE, CURSOR] }))),
  )

describe("vibest update's plan for vibestd", () => {
  const target = { version: "2.0.0", command: ["/v/2/bin/vibest"] }
  const ping = { protocol: PROTOCOL, version: "1.0.0", command: ["/v/1/bin/vibest"], instance: "i" }
  it("keeps, hands off or restarts, as Ping says; same version from another binary (npm over curl) is handed off", () => {
    assert.strictEqual(daemonPlan(undefined, target).action, "none")
    assert.strictEqual(daemonPlan({ ...ping, version: "2.0.0", command: target.command }, target).action, "keep")
    assert.strictEqual(daemonPlan({ ...ping, capabilities: { handoff: true } }, target).action, "handoff")
    assert.strictEqual(daemonPlan(ping, target).action, "restart")
    assert.strictEqual(
      daemonPlan({ ...ping, version: "2.0.0", capabilities: { handoff: true } }, target).action,
      "handoff",
    )
  })
})

const busyPiSubagent = Effect.gen(function* () {
  const sessionStore = yield* SessionStore.Service
  const sessions = yield* Session.Service
  const repo = yield* makeRepository
  const key = yield* projectOf(repo)
  yield* sessionStore.startRoot(
    key,
    "pi",
    false,
    { runtime: RUNTIME, target: { id: "test/coord" } },
    { agent: "coordinator" },
  )

  const { id } = yield* sessions.spawn({
    agent: "general",
    machine: { id: "local" },
    root: repo,
    parentSessionId: "creator",
    projectId: key,
    name: "t",
    prompt: "do it",
    runtime: "herdr",
    harness: "pi",
  })

  yield* until(sessionStore.getSession(id), (w) => !!w && (w.process?.placedAt ?? null) !== null)
  yield* sessions.check(id)
  const pid = (yield* sessionStore.getSession(id))!.process!.pid!

  return { sessionStore, inboxStore: yield* InboxStore.Service, sessions, id, pid }
})

describe("restart in place", () => {
  test(
    "a restart mid-execution: SIGTERM to the harness pid only, its exit and aborted execution end not recorded while it is down, the same terminal runs it again on the same conversation, then one continue and an execution end that sends nothing",
    Effect.gen(function* () {
      const { sessionStore, inboxStore, sessions, id, pid } = yield* busyPiSubagent
      const herdr = yield* FakeRuntime
      const processes = yield* FakeProcesses
      const outcomes = yield* Ref.make<ReadonlyArray<Restarted> | undefined>(undefined)
      const ran = yield* herdr.hold("run")
      yield* Effect.forkChild(sessions.restart([id]).pipe(Effect.flatMap((r) => Ref.set(outcomes, r))))
      yield* ran.reached
      assert.deepStrictEqual(yield* processes.signaled, [pid])
      assert.isTrue(yield* (yield* SessionLive.Service).restarting.has(id))
      yield* herdr.updateAgent(id, (a) => ({ ...a, alive: false, status: "idle" }))
      yield* writeEnd(id, "pi", { text: "", error: "aborted", aborted: true })
      yield* sessions.check(id)
      yield* sessions.send(id, "queued meanwhile")
      const down = (yield* sessionStore.getSession(id))!
      assert.isNull(exitedAt(down))
      assert.strictEqual(executionStateOf(down), "open")
      assert.deepStrictEqual(yield* entryPending(sessionStore, inboxStore, down.projectId), [])
      assert.isUndefined(yield* sessionStore.readyAt(id), "the old harness's ready report is gone")
      assert.isUndefined(pidOf(down), "so is its pid")
      const opened = (yield* herdr.callsTo("open")).length
      yield* sessionStore.noteIntegration(id, { version: VERSION, protocol: PROTOCOL })
      yield* ran.release()
      const [run] = yield* herdr.callsTo("run")
      assert.deepStrictEqual([run!.argv[0], run!.argv[4]], ["sh", "pi"])
      assert.include(
        run!.env,
        `VIBEST_PROCESS=${yield* sessionStore.currentProcessId(id)}`,
        "a subagent restarted in its pane names its new process",
      )
      assert.includeMembers([...run!.argv], ["--session-id", (down.process?.harnessSessionId ?? null)!])
      const [outcome] = (yield* untilVirtual(Ref.get(outcomes), (o) => o !== undefined))!
      assert.deepInclude(outcome, { id, ok: true, message: `${id} restarted; its interrupted execution continues` })
      assert.strictEqual((yield* herdr.callsTo("open")).length, opened, "no new terminal")
      const row = (yield* sessionStore.getSession(id))!
      assert.isFalse(yield* (yield* SessionLive.Service).restarting.has(id))
      assert.notStrictEqual(row.process?.pid, pid)
      assert.strictEqual(executionStateOf(row), "open")
      assert.strictEqual(run!.argv.at(-1), noticeEnvelope(continueText(VERSION)))
      yield* herdr.seedAgent("test/coord")
      yield* writeEnd(id, "pi", { text: "done\nstatus: completed" })
      yield* herdr.endExecution(id)
      yield* sessions.check(id)
      assert.deepStrictEqual(yield* entryPending(sessionStore, inboxStore, row.projectId), [])
      assert.include((yield* sessionStore.latestReply(id))!.text, "done")
    }),
  )

  test(
    "a restart after the old process went idle without its execution end: the new process, of which its runtime knows no state yet, keeps the execution it continues past the hook grace",
    Effect.gen(function* () {
      const { sessionStore, sessions, id } = yield* busyPiSubagent
      const herdr = yield* FakeRuntime
      yield* herdr.endExecution(id)
      yield* sessions.check(id)
      const ran = yield* herdr.hold("run")
      const restarted = yield* Effect.forkChild(sessions.restart([id]))
      yield* ran.reached
      const looked = yield* herdr.hold("state")
      yield* sessionStore.noteIntegration(id, { version: VERSION, protocol: PROTOCOL })
      yield* ran.release()
      const [outcome] = yield* Fiber.join(restarted)
      assert.deepInclude(outcome, { id, ok: true, message: `${id} restarted; its interrupted execution continues` })
      yield* looked.reached
      yield* (yield* FakeProcesses).set(pidOf((yield* sessionStore.getSession(id))!)!, "alive")
      yield* herdr.updateAgent(id, (a) => ({ ...a, status: "unknown" }))
      yield* looked.release()
      yield* TestClock.adjust("11 seconds")
      yield* sessions.check(id)
      assert.strictEqual(executionStateOf((yield* sessionStore.getSession(id))!), "open")
    }),
  )

  test(
    "a second restart of an agent already being restarted joins it: one signal, one run, one continue notice, both callers get the result",
    Effect.gen(function* () {
      const { sessionStore, sessions, id, pid } = yield* busyPiSubagent
      const herdr = yield* FakeRuntime
      const processes = yield* FakeProcesses
      const ran = yield* herdr.hold("run")
      const first = yield* Effect.forkChild(sessions.restart([id]))
      yield* ran.reached
      const second = yield* Effect.forkChild(sessions.restart([id, id]))
      yield* Effect.yieldNow
      yield* herdr.updateAgent(id, (a) => ({ ...a, alive: false, status: "idle" }))
      yield* sessionStore.noteIntegration(id, { version: VERSION, protocol: PROTOCOL })
      yield* ran.release()
      const outcomes = [yield* Fiber.join(first), yield* Fiber.join(second)]
      assert.deepStrictEqual(
        outcomes.map((o) => o.map((r) => r.ok)),
        [[true], [true]],
      )
      assert.deepStrictEqual(yield* processes.signaled, [pid])
      assert.lengthOf(yield* herdr.callsTo("run"), 1)
      assert.strictEqual((yield* herdr.callsTo("run"))[0]!.argv.at(-1), noticeEnvelope(continueText(VERSION)))
    }),
  )

  it("an entry session's continue notice keeps the whole instruction, including a long version", () => {
    const version = "10.20.300-beta.4000+build.5"

    const message = detailOf([{ sender: { type: "vibest" }, message: noticeEnvelope(continueText(version)) }])[0]!
      .message

    assert.isTrue(message.startsWith(CONTINUE))

    assert.isTrue(message.includes(version))
  })

  const workingEntry = (harness: "cursor" | "pi") =>
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const herdr = yield* FakeRuntime
      const projectId = yield* projectOf(yield* makeRepository)
      yield* sessionStore.startRoot(
        projectId,
        harness,
        false,
        {
          runtime: RUNTIME,
          target: { id: "test/coord" },
        },
        { agent: "coordinator" },
      )
      yield* herdr.seedAgent("test/coord")
      yield* herdr.updateAgent("test/coord", (a) => ({ ...a, status: "working" }))
      const entry = (yield* sessionStore.latestRoot(projectId))!
      yield* sessionStore.noteConversation(entry.id, "conversation-1")
      yield* sessionStore.patchLive(entry.id, { pid: 100 })

      return { sessionStore, inboxStore: yield* InboxStore.Service, herdr, id: entry.id, projectId }
    })

  test(
    "a Cursor entry session (no integration reports its pid or its readiness): never listed as outdated, and a restart asked for anyway signals and runs nothing",
    Effect.gen(function* () {
      const { herdr, id } = yield* workingEntry("cursor")
      const sessions = yield* Session.Service
      const processes = yield* FakeProcesses
      assert.deepStrictEqual(yield* sessions.outdated, [])
      const [outcome] = yield* sessions.restart([id])
      assert.deepInclude(outcome, { id, ok: false })
      assert.include(outcome!.message, "start it again yourself")
      assert.deepStrictEqual(yield* processes.signaled, [])
      assert.deepStrictEqual(yield* herdr.callsTo("run"), [])
    }),
  )

  test(
    "a Pi entry session (inbox subscribe) with an open execution, after its idle subagent: waits for its integration's ready report even when the runtime sees it idle, then the continue notice is in the launch argv of the process that continues the execution",
    Effect.gen(function* () {
      const { sessionStore, inboxStore, sessions, id: sub, pid } = yield* busyPiSubagent
      const processes = yield* FakeProcesses
      const herdr = yield* FakeRuntime
      const projectId = (yield* sessionStore.getSession(sub))!.projectId
      const entryId = (yield* sessionStore.latestRoot(projectId))!.id
      yield* herdr.seedAgent("test/coord")
      yield* herdr.updateAgent("test/coord", (a) => ({ ...a, status: "working" }))
      yield* sessionStore.noteConversation(entryId, "conversation-1")
      yield* sessionStore.patchLive(entryId, { pid: 400 })
      yield* sessionStore.startObserved(entryId, "work in flight", 1)
      const interrupted = yield* sessionStore.openExecution(entryId)
      assert.isDefined(interrupted)
      yield* herdr.endExecution(sub)
      yield* Ref.set(herdr.onStarted, (session) =>
        Clock.currentTimeMillis.pipe(
          Effect.flatMap((at) =>
            sessionStore.patchLive(session, {
              ready: at,
              pid: 600,
              integration: { version: VERSION, protocol: PROTOCOL },
            }),
          ),
        ),
      )
      const outcomes = yield* Ref.make<ReadonlyArray<Restarted> | undefined>(undefined)
      yield* Effect.forkChild(sessions.restart([entryId, sub]).pipe(Effect.flatMap((r) => Ref.set(outcomes, r))))
      yield* until(herdr.callsTo("run"), (runs) => runs.some((r) => r.env.includes(`VIBEST_SESSION_ID=${entryId}`)))
      yield* until(processes.signaled, (signaled) => [pid, 400].every((p) => signaled.includes(p)))
      yield* sessionStore.patchLive(entryId, { pid: 500, ready: null })
      yield* sessionStore.noteIntegration(entryId, { version: VERSION, protocol: PROTOCOL })
      yield* herdr.updateAgent("test/coord", (a) => ({ ...a, status: "idle" }))
      yield* TestClock.adjust("5 seconds")
      assert.isUndefined(yield* Ref.get(outcomes), "not done before the integration's ready report")
      yield* sessionStore.patchLive(entryId, { ready: 2 })
      const done = (yield* untilVirtual(Ref.get(outcomes), (o) => o !== undefined))!
      assert.sameDeepMembers(
        done.map((o) => [o.id, o.ok]),
        [
          [sub, true],
          [entryId, true],
        ],
      )
      assert.deepStrictEqual(
        yield* entryPending(sessionStore, inboxStore, projectId),
        [],
        "the continuation waits behind nothing",
      )
      assert.strictEqual(
        yield* sessionStore.openExecution(entryId),
        interrupted,
        "the interrupted execution stays open",
      )
      const entryRun = (yield* herdr.callsTo("run")).find((c) => c.env.includes(`VIBEST_SESSION_ID=${entryId}`))
      assert.ok(entryRun, "the entry session is restarted by typing env")
      assert.strictEqual(
        entryRun.argv.at(-1),
        noticeEnvelope(continueText(VERSION)),
        "the continuation is in the argv of the process that continues the execution",
      )
      assert.ok(entryRun.env.includes(`VIBEST_PROCESS=${yield* sessionStore.currentProcessId(entryId)}`))
      assert.deepStrictEqual([entryRun.argv[0], entryRun.argv[4]], ["sh", "pi"])

      const identity = new Set([
        "VIBEST_SESSION_ID",
        "VIBEST_PROCESS",
        "VIBEST_EXECUTION",
        "VIBEST_PROJECT_ID",
        "VIBEST_PROJECT_DIR",
        "VIBEST_SCRATCHPAD_DIR",
        "VIBEST_TASK_ID",
        "VIBEST_AGENT",
        "VIBEST_HARNESS",
        "VIBEST_RUNTIME",
        "VIBEST_HOME",
        "VIBEST_CLI",
      ])

      for (const pair of entryRun.env) assert.ok(identity.has(pair.slice(0, pair.indexOf("="))), pair)
    }).pipe(Effect.provideService(VibestCommand, ["/own/bin/vibest"])),
  )

  test(
    "an entry session the runtime calls idle still continues when the update command is running in its process tree",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const sessions = yield* Session.Service
      const processes = yield* FakeProcesses
      const herdr = yield* FakeRuntime
      const projectId = yield* projectOf(yield* makeRepository)
      yield* sessionStore.startRoot(
        projectId,
        "pi",
        false,
        {
          runtime: RUNTIME,
          target: { id: "test/coord" },
        },
        { agent: "coordinator" },
      )
      yield* herdr.seedAgent("test/coord")
      const id = (yield* sessionStore.latestRoot(projectId))!.id
      yield* sessionStore.noteConversation(id, "conversation-1")
      yield* sessionStore.patchLive(id, { pid: 400 })
      yield* sessionStore.startObserved(id, "work in flight", 1)
      yield* processes.setTree(400, [400, 900])
      const held = yield* herdr.hold("run")
      yield* Effect.forkChild(sessions.restartLater([id], 900))
      yield* held.reached
      yield* sessionStore.noteIntegration(id, { version: VERSION, protocol: PROTOCOL })
      yield* sessionStore.patchLive(id, { ready: 2, pid: 500 })
      yield* held.release()
      yield* untilVirtual(herdr.callsTo("run").pipe(Effect.map((calls) => calls.map((c) => c.argv.at(-1)))), (last) =>
        last.includes(noticeEnvelope(continueText(VERSION))),
      )
      assert.deepStrictEqual(yield* entryPending(sessionStore, yield* InboxStore.Service, projectId), [])
    }).pipe(Effect.provideService(VibestCommand, ["/own/bin/vibest"])),
  )

  test(
    "a ready report records the integration it names, not whatever an older report left noted",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const projectId = yield* projectOf(yield* makeRepository)
      yield* sessionStore.startRoot(
        projectId,
        "pi",
        false,
        {
          runtime: RUNTIME,
          target: { id: "test/coord" },
        },
        { agent: "coordinator" },
      )
      const id = (yield* sessionStore.latestRoot(projectId))!.id
      yield* sessionStore.noteConversation(id, "conversation-1")
      yield* sessionStore.noteIntegration(id, { version: "0.0.0-old", protocol: PROTOCOL })
      yield* sessionStore.patchLive(id, { ready: 1, pid: 500, integration: { version: VERSION, protocol: PROTOCOL } })
      const ready = (yield* eventsOf(id, "process.ready")).at(-1)
      assert.deepStrictEqual(ready?.data.integration, { version: VERSION, protocol: PROTOCOL })
      assert.strictEqual(ready?.data.pid, 500)
    }),
  )

  test(
    "the integration a session reports is stored on its process, so outdated stops listing it",
    Effect.gen(function* () {
      const { sessionStore, sessions, id } = yield* busyPiSubagent
      yield* sessionStore.noteIntegration(id, { version: "0.0.0-old", protocol: PROTOCOL })
      assert.deepStrictEqual(
        (yield* sessions.outdated).map((a) => [a.id, a.integration]),
        [[id, "0.0.0-old"]],
      )
      yield* sessionStore.noteIntegration(id, { version: VERSION, protocol: PROTOCOL })
      assert.deepStrictEqual((yield* eventsOf(id, "process.updated")).at(-1)?.data.integration, {
        version: VERSION,
        protocol: PROTOCOL,
      })
      assert.deepStrictEqual(yield* (yield* restartSessions).outdated, [])
    }),
  )

  test(
    "the old harness's report after the new process.start is not its answer, even for a fresh Session service",
    Effect.gen(function* () {
      const { sessionStore, sessions, id, pid } = yield* busyPiSubagent
      const herdr = yield* FakeRuntime
      yield* sessionStore.noteConversation(id, "conv-1")
      const held = yield* herdr.hold("run", id)
      const outcomes = yield* Ref.make<ReadonlyArray<Restarted> | undefined>(undefined)
      yield* Effect.forkChild(sessions.restart([id]).pipe(Effect.flatMap((rows) => Ref.set(outcomes, rows))))
      yield* held.reached
      const [restarted] = (yield* eventsOf(id, "process.started")).slice(-1)
      yield* writeEnd(id, "pi", { text: "status: completed\nsummary: old harness" })
      assert.isAbove(restarted!.id, 0)
      assert.lengthOf(yield* eventsOf(id, "session.execution.succeeded"), 0)
      yield* sessionStore.noteIntegration(id, { version: VERSION, protocol: PROTOCOL })
      yield* held.release()
      const [outcome] = (yield* untilVirtual(Ref.get(outcomes), (rows) => rows !== undefined))!
      assert.strictEqual(outcome?.ok, true, outcome?.message)
      assert.notStrictEqual((yield* sessionStore.getSession(id))!.process?.pid, pid)
      yield* sessions.check(id)
      const freshSessions = yield* restartSessions
      yield* freshSessions.check(id)
      assert.strictEqual((yield* eventsOf(id, "session.execution.succeeded")).length, 0)
      assert.isUndefined(yield* sessionStore.latestReply(id))
    }),
  )

  test(
    "an idle in-place restart after Turn 1 omits VIBEST_EXECUTION from run env",
    Effect.gen(function* () {
      const { sessionStore, sessions, id } = yield* busyPiSubagent
      const herdr = yield* FakeRuntime
      yield* sessionStore.noteConversation(id, "conv-idle-restart")
      yield* writeEnd(id, "pi", { text: "turn 1 done" })
      yield* herdr.endExecution(id)
      yield* sessions.check(id)
      assert.isUndefined(yield* sessionStore.openExecution(id))
      const ran = yield* herdr.hold("run")
      const restarting = yield* Effect.forkChild(sessions.restart([id]))
      yield* ran.reached
      yield* sessionStore.noteIntegration(id, { version: VERSION, protocol: PROTOCOL })
      yield* ran.release()
      const [outcome] = yield* Fiber.join(restarting)
      assert.deepInclude(outcome, { id, ok: true })
      const [run] = yield* herdr.callsTo("run")
      assert.isFalse(run!.env.some((pair) => pair.startsWith("VIBEST_EXECUTION=")))
    }),
  )
})

const busyClaudeSubagent = (confirmsTask: boolean) =>
  Effect.gen(function* () {
    const sessionStore = yield* SessionStore.Service
    const sessions = yield* Session.Service
    const herdr = yield* FakeRuntime
    const processes = yield* FakeProcesses

    const pids = yield* Ref.make(700)

    if (!confirmsTask)
      yield* Ref.set(herdr.onStarted, (session) =>
        Effect.gen(function* () {
          const pid = yield* Ref.updateAndGet(pids, (current) => current + 1)
          yield* processes.trackRunning(pid)
          yield* sessionStore.patchLive(session, { ready: yield* Clock.currentTimeMillis, pid })
        }),
      )
    const repo = yield* makeRepository
    const key = yield* projectOf(repo)
    yield* sessionStore.startRoot(
      key,
      "claude",
      false,
      { runtime: RUNTIME, target: { id: "test/coord" } },
      { agent: "coordinator" },
    )

    const { id } = yield* sessions.spawn({
      agent: "general",
      machine: { id: "local" },
      root: repo,
      parentSessionId: "creator",
      projectId: key,
      name: "t",
      prompt: "do it",
      runtime: "herdr",
      harness: "claude",
    })

    yield* until(sessionStore.getSession(id), (w) => !!w && (w.process?.placedAt ?? null) !== null)
    yield* sessions.check(id)
    const conversation = (yield* sessionStore.getSession(id))!.process!.harnessSessionId!

    return { sessionStore, sessions, id, conversation }
  })

const restartedArgv = (id: string) =>
  Effect.gen(function* () {
    const sessionStore = yield* SessionStore.Service
    const herdr = yield* FakeRuntime
    const ran = yield* herdr.hold("run")
    const restarting = yield* Effect.forkChild((yield* Session.Service).restart([id]))
    yield* ran.reached
    yield* sessionStore.noteIntegration(id, { version: VERSION, protocol: PROTOCOL })
    yield* ran.release()
    const [outcome] = yield* Fiber.join(restarting)
    assert.deepInclude(outcome, { id, ok: true })

    return (yield* herdr.callsTo("run"))[0]!.argv
  })

describe("restart of a Claude subagent in its first execution", () => {
  test(
    "the harness took the first task: the restart resumes its conversation",
    Effect.gen(function* () {
      const { id, conversation } = yield* busyClaudeSubagent(true)
      const argv = yield* restartedArgv(id)
      assert.includeMembers([...argv], ["--resume", conversation])
      assert.notInclude([...argv], "--session-id")
    }),
  )

  test(
    "the harness never confirmed the first task: the fresh start gets a new conversation id, never the one its last process ran",
    Effect.gen(function* () {
      const { sessionStore, id, conversation } = yield* busyClaudeSubagent(false)
      const argv = yield* restartedArgv(id)
      const fresh = argv[argv.indexOf("--session-id") + 1]!
      assert.notInclude([...argv], "--resume")
      assert.notStrictEqual(fresh, conversation)
      assert.strictEqual((yield* sessionStore.getSession(id))!.process?.harnessSessionId, fresh)
    }),
  )

  test(
    "a relaunch that never reports back names what its terminal shows",
    Effect.gen(function* () {
      const { sessions, id } = yield* busyClaudeSubagent(true)
      const ran = yield* (yield* FakeRuntime).hold("run")
      const restarting = yield* Effect.forkChild(sessions.restart([id]))
      yield* ran.reached
      yield* ran.release()
      yield* TestClock.adjust(RESTART_TIMEOUT)
      const [outcome] = yield* Fiber.join(restarting)
      assert.deepInclude(outcome, { id, ok: false })
      assert.isTrue(outcome!.message.endsWith(`${peekHint(id)}\nIts terminal shows:\npane tail`), outcome!.message)
    }),
  )
})
