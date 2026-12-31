import { assert, describe, it } from "@effect/vitest"
import { processesOn, TEST_HERDR } from "@vibest/cli/fakes/fakes"
import { asCli, client, test } from "@vibest/cli/fakes/rpc-helpers"
import { Bus, TerminalExited } from "@vibest/core/bus"
import { harnessIdOf, placedTerminal, runtimeOf, terminalOf } from "@vibest/core/database/rows"
import { rootPending, projectOf } from "@vibest/core/fakes/directory"
import { FakeProcesses } from "@vibest/core/fakes/fake-processes"
import { until, untilVirtual } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { InboxStore } from "@vibest/core/inbox/store"
import { Processes } from "@vibest/core/runtime/processes"
import { HARNESS_EXIT_WAIT } from "@vibest/core/session/release"
import { unwrapped } from "@vibest/core/session/replies"
import { SessionStore } from "@vibest/core/session/store"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { Session } from "@vibest/schema/session"
import { Cause, Effect, Exit, Fiber, FileSystem } from "effect"
import { TestClock } from "effect/testing"

import { services } from "../src/vibestd/platform.bun.ts"

const refuseRealKills = Effect.gen(function* () {
  const real = process.kill.bind(process)
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      process.kill = ((pid: number, signal?: string | number) => {
        throw new Error(`test called real process.kill(${pid}, ${String(signal)})`)
      }) as typeof process.kill
    }),
    () =>
      Effect.sync(() => {
        process.kill = real
      }),
  )
})

const HARNESS = 4242

const workingRoot = (harness: "pi" | "grok", pid: number | undefined) =>
  Effect.gen(function* () {
    yield* refuseRealKills
    const sessionStore = yield* SessionStore.Service
    const inboxStore = yield* InboxStore.Service
    const herdr = yield* FakeRuntime
    const processes = yield* FakeProcesses
    const repo = yield* makeRepository
    const c = yield* asCli(yield* client, repo)
    const paneId = "test/p1"
    yield* herdr.seedAgent(paneId)
    yield* herdr.updateAgent(paneId, (a) => ({ ...a, status: "working" }))
    yield* processes.set(HARNESS, "alive")

    const started = yield* c["server.session"]["session.claim"]({
      headers: {},
      payload: {
        agent: "coordinator",
        harness,
        terminal: { id: paneId },
        runtime: TEST_HERDR,
        ...(pid !== undefined && { pid }),
      },
    })

    yield* sessionStore.noteConversation(started.sessionId, "conversation-1")
    const { execution } = yield* sessionStore.startExecution(started.sessionId, 1)
    yield* sessionStore.acceptExecution(started.sessionId, execution)
    const projectId = yield* projectOf(repo)
    const root = (yield* sessionStore.lastOpenedRoot(projectId))!
    const origin = { runtime: runtimeOf(root), target: terminalOf(root)!.target }
    const child = Session.Id.make("ses_aaaaaaaaaaaa0000000000000A")
    yield* sessionStore.insertSession(
      {
        id: child,
        agent: "general",
        name: "n",
        harnessId: "pi",
        provider: null,
        model: null,
        harnessSessionId: null,
        runtime: TEST_HERDR,
        terminal: { id: "test/p0" },
        status: "idle",
        startedAt: 1,
        exitedAt: null,
        executionState: "none",
        executionPromptedAt: 0,
        createdAt: 1,
        lastActiveAt: 1,
      },
      projectId,
      { parentSessionId: root.id },
    )
    yield* inboxStore.insertInbox({
      sessionId: child,
      text: "waiting for the root session",
    })

    const harnessStartsIn = (terminal: string) =>
      Effect.andThen(herdr.addPane(terminal, terminal, "/"), processes.set(5151, "alive"))

    const moveTo = (terminal: string, to: "pi" | "claude" | "grok" = harness) =>
      Effect.gen(function* () {
        yield* harnessStartsIn(terminal)

        return yield* c["server.session"]["session.claim"]({
          headers: {},
          payload: {
            sessionId: started.sessionId,
            agent: "coordinator",
            harness: to,
            harnessSession: "move",
            terminal: { id: terminal },
            runtime: TEST_HERDR,
            ...(pid !== undefined && { pid: 5151 }),
          },
        })
      })

    const startAt = (terminal: string, harness: "pi" | "claude" = "pi") =>
      c["server.session"]["session.claim"]({
        headers: {},
        payload: {
          agent: "coordinator",
          harness,
          harnessSession: "continue",
          terminal: { id: terminal },
          runtime: TEST_HERDR,
          pid: 5151,
        },
      })

    const pending = Effect.map(rootPending(sessionStore, inboxStore, projectId), (rows) =>
      rows.map((r) => unwrapped(r.text)),
    )

    return {
      sessionStore,
      inboxStore,
      herdr,
      processes,
      c,
      paneId,
      origin,
      projectId,
      started,
      moveTo,
      startAt,
      pending,
    }
  })

const workingPiRoot = workingRoot("pi", HARNESS)

const workingGrokRoot = workingRoot("grok", undefined)

describe("Session.Claim move: SIGTERM to the recorded harness PID only, never a group (without a PID the terminal is closed); what waits is kept for the next launch", () => {
  it.effect(
    "terminate signals one valid PID: ESRCH is sent; EPERM or anything else, or an invalid PID, is denied",
    () =>
      Effect.gen(function* () {
        yield* refuseRealKills
        const asked: Array<number> = []

        const processes = yield* Effect.gen(function* () {
          return yield* Processes.Service
        }).pipe(
          Effect.provide(
            processesOn({
              liveness: () => "exited",
              terminate: (pid) => {
                asked.push(pid)

                if (pid === 42) throw Object.assign(new Error("gone"), { code: "ESRCH" })

                if (pid === 99) throw Object.assign(new Error("denied"), { code: "EPERM" })

                if (pid === 100) throw new Error("boom")
              },
              signalGroup: () => {},
              pid: 1,
              uid: undefined,
            }),
          ),
          Effect.provide(services),
        )

        for (const pid of [0, -1, 1.5, 1]) assert.strictEqual(yield* processes.terminate(pid), "denied", `${pid}`)
        assert.strictEqual(yield* processes.terminate(42), "sent")
        assert.strictEqual(yield* processes.terminate(99), "denied")
        assert.strictEqual(yield* processes.terminate(100), "denied")
        assert.strictEqual(yield* processes.terminate(7), "sent")
        assert.deepStrictEqual(asked, [42, 99, 100, 7])
      }).pipe(Effect.provide(services)),
  )

  test(
    "move: SIGTERM to the harness PID only, its old terminal closed, resumes the same conversation and keeps pending messages",
    Effect.gen(function* () {
      const s = yield* workingPiRoot
      yield* s.processes.set(7777, "alive")
      yield* s.sessionStore.patchLive(s.started.sessionId, { pid: 7777 })
      const moved = yield* s.moveTo("test/p2")
      assert.deepStrictEqual(yield* s.processes.signaled, [7777])
      assert.deepStrictEqual(yield* s.herdr.callsTo("close"), [{ terminal: s.paneId }])
      assert.deepStrictEqual(yield* s.herdr.callsTo("send"), [])
      assert.deepInclude(moved, { sessionId: s.started.sessionId, harnessSessionId: "conversation-1" })
      const row = (yield* s.sessionStore.lastOpenedRoot(s.projectId))!
      assert.strictEqual(terminalOf(row)?.target["id"], "test/p2")
      assert.strictEqual(row.process?.pid, 5151)
      assert.deepStrictEqual(yield* s.pending, ["waiting for the root session"])
    }),
    { statusEvents: true },
  )

  for (const [name, closed] of [
    ["is closed", undefined],
    ["is already gone", "not_found"],
  ] as const)
    test(
      `move of a harness that reports no process: its terminal ${name}, the same conversation resumes`,
      Effect.gen(function* () {
        const s = yield* workingGrokRoot
        const held = yield* s.herdr.hold("close", s.paneId)
        const moving = yield* Effect.forkChild(s.moveTo("test/p2"))
        yield* held.reached
        yield* held.release(closed)
        const moved = yield* Fiber.join(moving)
        assert.deepInclude(moved, { sessionId: s.started.sessionId, harnessSessionId: "conversation-1" })
        assert.deepStrictEqual(yield* s.processes.signaled, [])
        const row = (yield* s.sessionStore.lastOpenedRoot(s.projectId))!
        assert.strictEqual(terminalOf(row)?.target["id"], "test/p2")
        assert.deepStrictEqual(yield* s.pending, ["waiting for the root session"])
      }),
      { statusEvents: true },
    )

  test(
    "the CLI gone while the old terminal closes: the move is recorded to its end",
    Effect.gen(function* () {
      const s = yield* workingGrokRoot
      const held = yield* s.herdr.hold("close", s.paneId)
      const moving = yield* Effect.forkChild(s.moveTo("test/p2"))
      yield* held.reached
      yield* Fiber.interrupt(moving)
      yield* held.release()
      yield* untilVirtual(
        s.sessionStore.lastOpenedRoot(s.projectId),
        (row) => row !== undefined && placedTerminal(row)?.target["id"] === "test/p2",
      )
      assert.deepStrictEqual(yield* s.pending, ["waiting for the root session"])
    }),
    { statusEvents: true },
  )

  test(
    "a harness that reports no process, whose terminal cannot be closed: the session stays and the reason is told",
    Effect.gen(function* () {
      const s = yield* workingGrokRoot
      const held = yield* s.herdr.hold("close", s.paneId)
      const moving = yield* Effect.forkChild(Effect.exit(s.moveTo("test/p2")))
      yield* held.reached
      yield* held.release("failed")
      const result = yield* Fiber.join(moving)
      assert.isTrue(Exit.isFailure(result))
      assert.include(
        String(Cause.squash((result as Exit.Failure<unknown, unknown>).cause)),
        "closing its terminal failed",
      )
      const row = (yield* s.sessionStore.lastOpenedRoot(s.projectId))!
      assert.strictEqual(terminalOf(row)?.target["id"], s.paneId)
      assert.deepStrictEqual(yield* s.pending, ["waiting for the root session"])
    }),
  )

  test(
    "move with another harness: the same root session, whose record is that harness's first message",
    Effect.gen(function* () {
      const s = yield* workingPiRoot
      const fs = yield* FileSystem.FileSystem
      yield* s.sessionStore.startObserved(s.started.sessionId, "fix the login page", 1)
      const moved = yield* s.moveTo("test/p2", "claude")
      assert.deepInclude(moved, { sessionId: s.started.sessionId, harnessSessionId: null })
      const first = yield* fs.readFileString(moved.command.args.find((arg) => arg.endsWith("first-input.md"))!)
      assert.include(first, "handed over to you from pi by the user")
      assert.include(first, "Its execution in progress was interrupted by the handoff.")
      assert.include(first, "received from the user:\nfix the login page")
      assert.deepStrictEqual((yield* s.pending).slice(0, 1), ["waiting for the root session"])
      assert.strictEqual(harnessIdOf((yield* s.sessionStore.lastOpenedRoot(s.projectId))!), "claude")
    }),
  )

  test(
    "a harness that ignores SIGTERM: move fails after wait, the row stays at its terminal, nothing dropped",
    Effect.gen(function* () {
      const s = yield* workingPiRoot
      yield* s.processes.setSignalIgnored(true)
      const moving = yield* Effect.forkChild(Effect.exit(s.moveTo("test/p2")))
      yield* untilVirtual(
        Effect.sync(() => moving.pollUnsafe()),
        (exit) => exit !== undefined,
      )
      const result = yield* Fiber.join(moving)
      assert.isTrue(Exit.isFailure(result))
      assert.include(String(Cause.squash((result as Exit.Failure<unknown, unknown>).cause)), "did not exit")
      assert.deepStrictEqual(yield* s.processes.signaled, [HARNESS])
      const row = (yield* s.sessionStore.lastOpenedRoot(s.projectId))!
      assert.strictEqual(terminalOf(row)?.target["id"], s.paneId)
      assert.strictEqual(row.process?.harnessSessionId ?? null, "conversation-1")
      assert.deepStrictEqual(yield* s.pending, ["waiting for the root session"])
    }),
  )

  test(
    "move completes as soon as the runtime reports the harness exit, with no clock advance, while its PID still reads alive",
    Effect.gen(function* () {
      const s = yield* workingPiRoot
      yield* s.processes.setSignalIgnored(true)
      const moving = yield* Effect.forkChild(s.moveTo("test/p2"))
      yield* until(s.processes.signaled, (pids) => pids.length === 1)
      const terminal = { id: s.paneId }
      yield* (yield* Bus.Service).publish(TerminalExited, {
        runtime: s.origin.runtime,
        terminal,
        processes: yield* (yield* SessionStore.Service).processesAt(s.origin.runtime, terminal),
      })
      const moved = yield* Fiber.join(moving)
      assert.strictEqual(moved.sessionId, s.started.sessionId)
    }),
  )

  test(
    "a harness that exits without an event is moved at the deadline last look",
    Effect.gen(function* () {
      const s = yield* workingPiRoot
      yield* s.processes.setSignalIgnored(true)
      const moving = yield* Effect.forkChild(s.moveTo("test/p2"))
      yield* until(s.processes.signaled, (pids) => pids.length === 1)
      yield* s.processes.set(HARNESS, "exited")
      yield* TestClock.adjust(HARNESS_EXIT_WAIT)
      const moved = yield* Fiber.join(moving)
      assert.strictEqual(moved.sessionId, s.started.sessionId)
    }),
  )

  test(
    "the CLI interrupted after detach: the row is back at its terminal, and a start elsewhere is still refused",
    Effect.gen(function* () {
      const s = yield* workingPiRoot
      yield* s.processes.setSignalIgnored(true)
      const moving = yield* Effect.forkChild(s.moveTo("test/p2"))
      yield* untilVirtual(
        s.sessionStore.lastOpenedRoot(s.projectId),
        (row) => row !== undefined && placedTerminal(row) === undefined,
      )
      yield* Fiber.interrupt(moving)
      yield* untilVirtual(
        s.sessionStore.lastOpenedRoot(s.projectId),
        (row) => row !== undefined && placedTerminal(row)?.target["id"] === s.paneId,
      )
      assert.deepStrictEqual(yield* s.processes.signaled, [HARNESS])
      assert.deepStrictEqual(yield* s.pending, ["waiting for the root session"])
      const refused = yield* Effect.exit(s.startAt("test/p2"))
      assert.isTrue(Exit.isFailure(refused))
      assert.include(String(Cause.squash((refused as Exit.Failure<unknown, unknown>).cause)), "still running in")
    }),
  )

  test(
    "two reopens of an exited root session at once in two terminals: the project lock lets exactly one through",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const sessionStore = yield* SessionStore.Service
      const repo = yield* makeRepository
      const c = yield* asCli(yield* client, repo)

      for (const pane of ["test/p0", "test/p1", "test/p2"]) yield* herdr.seedAgent(pane)

      const claim = (terminal: string, harnessSession: "new" | "continue") =>
        c["server.session"]["session.claim"]({
          headers: {},
          payload: {
            agent: "coordinator",
            harness: "pi",
            harnessSession,
            terminal: { id: terminal },
            runtime: TEST_HERDR,
          },
        })

      const first = yield* claim("test/p0", "new")
      yield* sessionStore.endProcess(first.sessionId, "exited")

      const exits = yield* Effect.all(
        ["test/p1", "test/p2"].map((terminal) => Effect.exit(claim(terminal, "continue"))),
        { concurrency: "unbounded" },
      )

      assert.deepStrictEqual(exits.map((e) => Exit.isSuccess(e)).toSorted(), [false, true])
    }),
  )
})
