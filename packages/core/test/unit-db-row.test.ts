import { assert, it } from "@effect/vitest"
import { database, place, session } from "@vibest/core/fakes/db"
import { projectOf } from "@vibest/core/fakes/directory"
import { memorySqlOnly } from "@vibest/core/fakes/sqlite"
import { SessionStore } from "@vibest/core/session/store"
import { KIND as RUNTIME } from "@vibest/runtime-herdr/terminal-runtime"
import { SessionId } from "@vibest/schema/id"
import { Effect } from "effect"

it.effect("a session row's open execution is the newest one and its last execution the one that ended before", () =>
  Effect.gen(function* () {
    const sessionStore = yield* SessionStore.Service
    const project = yield* projectOf("r")
    const child = SessionId.make("ses_aaaaaaaaaaaaChildSession01")
    const parent = (yield* sessionStore.startRoot(project, "pi", place, { agent: "coordinator" })).sessionId
    yield* sessionStore.insertSession(session(child, { terminal: null }), project, {
      parentSessionId: parent,
    })
    yield* sessionStore.placeProcess(child, { id: "t1" }, 42)
    const first = (yield* sessionStore.startExecution(child, 5)).execution
    yield* sessionStore.endExecution(
      child,
      { outcome: "failed", failure: { message: "rate_limit", kind: "limit" } },
      undefined,
      9,
    )
    const second = (yield* sessionStore.startExecution(child, 12)).execution
    const row = (yield* sessionStore.getSession(child))!
    assert.strictEqual(row.openExecution!.id, second)
    assert.deepInclude(row.lastExecution!, { id: first, outcome: "failed" })
  }).pipe(Effect.provide(database(memorySqlOnly))),
)

it.effect("processesAt binds the live processes at that runtime and terminal", () =>
  Effect.gen(function* () {
    const sessionStore = yield* SessionStore.Service
    const project = yield* projectOf("r")
    const here = SessionId.make("ses_aaaaaaaaaaaaLiveSession001")
    const terminal = { id: "pane-a" }
    yield* sessionStore.insertSession(
      session("ses_bbbbbbbbbbbbPaneBSession01", {
        terminal: { id: "pane-b" },
        createdAt: 0,
      }),
      project,
    )
    yield* sessionStore.insertSession(
      session("ses_ccccccccccccOtherRuntime01", { runtime: "other", terminal, createdAt: 0 }),
      project,
    )
    yield* sessionStore.insertSession(
      session("ses_eeeeeeeeeeeeExitedSess0001", { terminal, exitedAt: 5, createdAt: 0 }),
      project,
    )
    yield* sessionStore.insertSession(session(here, { terminal, createdAt: 1 }), project)
    const bound = yield* sessionStore.processesAt(RUNTIME, terminal)
    assert.deepStrictEqual(
      bound.map((p) => p.sessionId),
      [here],
    )
    assert.strictEqual(bound[0]!.process, (yield* sessionStore.getSession(here))!.process!.id)
    assert.deepStrictEqual(yield* sessionStore.processesAt(RUNTIME, { id: "missing" }), [])
  }).pipe(Effect.provide(database(memorySqlOnly))),
)

it.effect("leftTerminals lists the terminal an exited, unarchived session left that no live process uses", () =>
  Effect.gen(function* () {
    const sessionStore = yield* SessionStore.Service
    const project = yield* projectOf("r")

    const exited = (id: string, terminal: { readonly id: string }) =>
      sessionStore.insertSession(session(id, { terminal, exitedAt: 5, createdAt: 0 }), project)

    yield* exited("ses_aaaaaaaaaaaaLeftSession001", { id: "pane-left" })
    yield* exited("ses_bbbbbbbbbbbbReusedPane0001", { id: "pane-reused" })
    yield* sessionStore.insertSession(
      session("ses_ccccccccccccLiveSession001", { terminal: { id: "pane-reused" } }),
      project,
    )
    yield* sessionStore.insertSession(
      session("ses_ddddddddddddLiveSession002", { terminal: { id: "pane-live" } }),
      project,
    )
    yield* exited("ses_eeeeeeeeeeeeArchivedSess01", { id: "pane-archived" })
    yield* sessionStore.archive("ses_eeeeeeeeeeeeArchivedSess01")
    assert.deepStrictEqual(yield* sessionStore.leftTerminals, [{ runtime: RUNTIME, target: { id: "pane-left" } }])
  }).pipe(Effect.provide(database(memorySqlOnly))),
)

it.effect("reopening a Claude root session with Pi stores Pi as its choice", () =>
  Effect.gen(function* () {
    const sessionStore = yield* SessionStore.Service
    const project = yield* projectOf("r")
    const { sessionId } = yield* sessionStore.startRoot(project, "claude", place, { agent: "coordinator" })
    yield* sessionStore.startRoot(project, "pi", place, { agent: "coordinator", targetSessionId: sessionId })
    const row = (yield* sessionStore.getSession(sessionId))!
    assert.deepStrictEqual([row.choice.harness, row.process?.harness], ["pi", "pi"])
  }).pipe(Effect.provide(database(memorySqlOnly))),
)
