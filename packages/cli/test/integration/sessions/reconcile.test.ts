import { assert, describe } from "@effect/vitest"
import { restartSessions, restartWithRuntimePlugin, sessionFrom } from "@vibest/cli/fakes/session"
import { exitedAt } from "@vibest/core/database/rows"
import { projectOf } from "@vibest/core/fakes/directory"
import { FakeProcesses } from "@vibest/core/fakes/fake-processes"
import { until } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { Session as CoreSession, START_TIMEOUT } from "@vibest/core/session"
import { SessionStore } from "@vibest/core/session/store"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { Session } from "@vibest/schema/session"
import { testEffect } from "@vibest/util/fakes/effect"
import { Deferred, Effect, HashMap } from "effect"
import { TestClock } from "effect/testing"

const TEST_HERDR = "herdr"

const test = <E, R>(name: string, program: Effect.Effect<void, E, R>) =>
  testEffect(sessionFrom({ hooked: ["pi"] }))(name, () => program)

const startupSettled = (sessions: CoreSession.Interface) => until(sessions.inMemory, (memory) => memory.reconciles >= 1)

describe("reconcile: a terminal whose agent has not started", () => {
  test(
    "a pending launch is checked again after the start timeout, and ended once the runtime says it is gone",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const herdr = yield* FakeRuntime
      const repo = yield* makeRepository
      const projectId = yield* projectOf(repo)
      const id = Session.Id.make("ses_ccccccccccccReconcilePend0")
      yield* herdr.addPane("w8:pending", "w8", repo)
      yield* startupSettled(yield* CoreSession.Service)
      yield* sessionStore.insertSession(
        {
          id,
          agent: "general",
          name: "pending",
          harnessId: "pi",
          provider: null,
          model: null,
          harnessSessionId: null,
          runtime: TEST_HERDR,
          terminal: { id: "w8:pending" },
          status: "unknown",
          startedAt: 1,
          exitedAt: null,
          executionState: "open",
          executionPromptedAt: 1,
          createdAt: 1,
          lastActiveAt: 1,
        },
        projectId,
        { cwd: repo },
      )
      const sessions = yield* restartSessions
      yield* startupSettled(sessions)
      assert.isNull(exitedAt((yield* sessionStore.getSession(id))!))
      yield* herdr.seedAgent("w8:pending")
      yield* herdr.updateAgent("w8:pending", (agent) => ({ ...agent, alive: false }))
      assert.isNull(exitedAt((yield* sessionStore.getSession(id))!))
      yield* TestClock.adjust(START_TIMEOUT)
      yield* until(sessionStore.getSession(id), (session) => (session ? exitedAt(session) : undefined) != null)
    }),
  )

  test(
    "reconcile ends a claimed session whose recorded pid has exited even while its terminal still reports working",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const sessions = yield* CoreSession.Service
      const herdr = yield* FakeRuntime
      const processes = yield* FakeProcesses
      const repo = yield* makeRepository
      const projectId = yield* projectOf(repo)
      const pane = "w8:claimed"
      yield* herdr.seedAgent(pane)
      yield* herdr.updateAgent(pane, (agent) => ({ ...agent, status: "working" }))
      yield* startupSettled(sessions)

      const claimed = yield* sessionStore.startRoot(
        projectId,
        "pi",
        { runtime: TEST_HERDR, target: { id: pane } },
        { agent: "coordinator", pid: 77_001, projectDirectory: repo },
      )

      yield* processes.set(77_001, "alive")
      yield* sessions.check(claimed.sessionId)
      assert.isNull(exitedAt((yield* sessionStore.getSession(claimed.sessionId))!))
      assert.strictEqual((yield* sessionStore.getSession(claimed.sessionId))?.status, "working")

      yield* processes.set(77_001, "exited")
      yield* sessions.check(claimed.sessionId)
      assert.isNotNull(exitedAt((yield* sessionStore.getSession(claimed.sessionId))!))
    }),
  )

  test(
    "reconcile keeps a claimed session whose recorded pid is alive while its runtime still shows the shell, as hc does until its next foreground sample",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const sessions = yield* CoreSession.Service
      const herdr = yield* FakeRuntime
      const processes = yield* FakeProcesses
      const repo = yield* makeRepository
      const projectId = yield* projectOf(repo)
      const pane = "w8:typed"
      yield* herdr.seedAgent(pane)
      yield* herdr.updateAgent(pane, (agent) => ({ ...agent, alive: false }))
      yield* startupSettled(sessions)

      const claimed = yield* sessionStore.startRoot(
        projectId,
        "pi",
        { runtime: TEST_HERDR, target: { id: pane } },
        { agent: "coordinator", pid: 77_002, projectDirectory: repo },
      )

      yield* processes.set(77_002, "alive")
      yield* sessions.check(claimed.sessionId)
      assert.isNull(exitedAt((yield* sessionStore.getSession(claimed.sessionId))!))

      yield* processes.set(77_002, "exited")
      yield* sessions.check(claimed.sessionId)
      assert.isNotNull(exitedAt((yield* sessionStore.getSession(claimed.sessionId))!))
    }),
  )
})

describe("reconcile: the startup pass after a restart", () => {
  test(
    "waits for a runtime plugin that activates late, then ends a session whose terminal is gone",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const repo = yield* makeRepository
      const projectId = yield* projectOf(repo)
      const id = Session.Id.make("ses_ccccccccccccReconcileGone0")
      yield* startupSettled(yield* CoreSession.Service)
      yield* sessionStore.insertSession(
        {
          id,
          agent: "general",
          name: "gone",
          harnessId: "pi",
          provider: null,
          model: null,
          harnessSessionId: null,
          runtime: TEST_HERDR,
          terminal: { id: "w8:gone" },
          status: "unknown",
          startedAt: 1,
          exitedAt: null,
          executionState: "none",
          executionPromptedAt: 1,
          createdAt: 1,
          lastActiveAt: 1,
        },
        projectId,
        { cwd: repo },
      )
      const activated = yield* Deferred.make<void>()
      const sessions = yield* restartWithRuntimePlugin(Deferred.await(activated))
      yield* TestClock.withLive(Effect.sleep("300 millis"))
      assert.isNull(exitedAt((yield* sessionStore.getSession(id))!))
      yield* Deferred.succeed(activated, undefined)
      yield* startupSettled(sessions)
      yield* until(sessionStore.getSession(id), (session) => (session ? exitedAt(session) : undefined) != null)
    }),
  )
})

const leftShell = <E, R>(name: string, program: Effect.Effect<void, E, R>) =>
  testEffect(sessionFrom({ hooked: ["pi"], sessionTerminals: true }))(name, () => program)

describe("reconcile: a terminal a session left behind", () => {
  leftShell(
    "at start, vibestd closes a terminal still labelled with a session whose process ended, and leaves a live one and an unknown session's",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const herdr = yield* FakeRuntime
      const repo = yield* makeRepository
      const projectId = yield* projectOf(repo)
      const ended = Session.Id.make("ses_ccccccccccccLeftShell00001")
      const running = Session.Id.make("ses_ccccccccccccLiveShell00001")

      const row = (id: Session.Id, pane: string, exited: number | null) =>
        sessionStore.insertSession(
          {
            id,
            agent: "general",
            name: "shell",
            harnessId: "pi",
            provider: null,
            model: null,
            harnessSessionId: null,
            runtime: TEST_HERDR,
            terminal: { id: pane },
            status: "unknown",
            startedAt: 1,
            exitedAt: exited,
            executionState: "none",
            executionPromptedAt: 0,
            createdAt: 1,
            lastActiveAt: 1,
          },
          projectId,
          { cwd: repo },
        )

      const labelled = (pane: string, session: string, alive = false) =>
        herdr
          .seedAgent(pane)
          .pipe(Effect.andThen(herdr.updateAgent(pane, (agent) => ({ ...agent, alive, vibestSession: session }))))

      yield* startupSettled(yield* CoreSession.Service)
      yield* row(ended, "w9:left", 5)
      yield* row(running, "w9:live", null)
      yield* labelled("w9:left", ended, true)
      yield* labelled("w9:live", running, true)
      yield* labelled("w9:other", "ses_ccccccccccccOtherEnv000001")
      yield* startupSettled(yield* restartSessions)

      const panes = yield* herdr.panes
      assert.deepStrictEqual(
        ["w9:left", "w9:live", "w9:other"].map((pane) => HashMap.has(panes, pane)),
        [false, true, true],
      )
    }),
  )
})
